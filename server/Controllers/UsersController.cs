using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Route("api/users")]
public class UsersController : ControllerBase
{
    private readonly IAuthService _authService;

    public UsersController(IAuthService authService)
    {
        _authService = authService;
    }

    [HttpPost("signup")]
    [EnableRateLimiting(HostingExtensions.SignupPolicy)]
    public async Task<IActionResult> Signup(SignupRequest request)
    {
        var created = await _authService.SignupAsync(request);
        if (!created)
        {
            return Conflict(new { message = "An account with this email already exists." });
        }

        return Ok("Successfully signed");
    }

    [HttpPost("login")]
    [EnableRateLimiting(HostingExtensions.LoginPolicy)]
    [ServiceFilter(typeof(LoginThrottleFilter))]
    public async Task<IActionResult> Login(LoginRequest request)
    {
        var result = await _authService.LoginAsync(request);
        if (result is null)
        {
            return Unauthorized("Wrong email or password. Please try again.");
        }

        return Ok(result);
    }

    [HttpPut("profile")]
    [Authorize]
    public async Task<IActionResult> UpdateProfile(UpdateProfileRequest request)
    {
        var userId = User.FindFirstValue("userId");
        if (userId is null)
        {
            return Unauthorized();
        }

        var updated = await _authService.UpdateProfileAsync(userId, request.UserName);
        return updated ? Ok(new { userName = UserNameRules.Normalize(request.UserName) }) : NotFound();
    }

    // The account is always the caller's own (claim only, no id in route or body). A wrong
    // current password is a 400, never a 401: the client signs the user out on any 401.
    [HttpPost("password")]
    [Authorize]
    [EnableRateLimiting(HostingExtensions.LoginPolicy)]
    [ServiceFilter(typeof(AccountRateLimitFilter))]
    public async Task<IActionResult> ChangePassword(ChangePasswordRequest request)
    {
        var userId = User.FindFirstValue("userId");
        if (userId is null)
        {
            return Unauthorized();
        }

        var result = await _authService.ChangePasswordAsync(userId, request.CurrentPassword, request.NewPassword);
        switch (result.Outcome)
        {
            case ChangePasswordOutcome.Changed:
                return Ok(result.Session);
            case ChangePasswordOutcome.WrongPassword:
                return BadRequest(new { message = "Your current password is incorrect." });
            case ChangePasswordOutcome.SameAsCurrent:
                return BadRequest(new { message = "Choose a password you are not using now." });
            case ChangePasswordOutcome.Throttled:
                return TooManyAttempts(result.RetryAfter);
            default:
                return NotFound();
        }
    }

    [HttpDelete("me")]
    [Authorize]
    [EnableRateLimiting(HostingExtensions.LoginPolicy)]
    [ServiceFilter(typeof(AccountRateLimitFilter))]
    public async Task<IActionResult> DeleteAccount(DeleteAccountRequest request)
    {
        var userId = User.FindFirstValue("userId");
        if (userId is null)
        {
            return Unauthorized();
        }

        var result = await _authService.DeleteAccountAsync(userId, request.Password);
        switch (result.Outcome)
        {
            case DeleteAccountOutcome.Deleted:
                return NoContent();
            case DeleteAccountOutcome.WrongPassword:
                return BadRequest(new { message = "Your password is incorrect." });
            case DeleteAccountOutcome.OwnsProjects:
                var n = result.ProjectCount;
                return Conflict(new
                {
                    message = n == 1
                        ? "You own 1 project. Delete it first, or ask an admin."
                        : $"You own {n} projects. Delete them first, or ask an admin.",
                    code = "owns-projects",
                    projectCount = n,
                });
            case DeleteAccountOutcome.LastAdmin:
                return Conflict(new { message = "You are the only admin. Make another admin first.", code = "last-admin" });
            case DeleteAccountOutcome.Throttled:
                return TooManyAttempts(result.RetryAfter);
            default:
                return NotFound();
        }
    }

    // Grant or withdraw the caller's own consent to let the AI look at their plant photos (step 9). The claim is the
    // only account (no id in route or body). 200 with the new AI status, 400 bad body, 401, 404 (account gone),
    // 409 consent_version (the notice changed: read the status and ask again), 429, 503 ai_unavailable (AI is off,
    // so there is nothing to agree to).
    [HttpPut("ai-consent")]
    [Authorize]
    [ServiceFilter(typeof(AiRateLimitFilter))]
    [RequestSizeLimit(1024)]
    public async Task<IActionResult> SetAiConsent(
        AiConsentRequest request, [FromServices] IAiConsentService consent, [FromServices] IAiStatusService status, CancellationToken ct)
    {
        var userId = User.FindFirstValue("userId");
        if (userId is null)
        {
            return Unauthorized();
        }

        switch (await consent.SetAsync(userId, request.Agreed ?? false, request.Version, ct))
        {
            case AiConsentOutcome.Done:
                return Ok(await status.GetStatusAsync(userId, ct));
            case AiConsentOutcome.VersionMismatch:
                return Conflict(new { message = "The privacy notice has changed. Read it again before you agree.", code = "consent_version" });
            case AiConsentOutcome.Disabled:
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "AI suggestions are not available.", code = "ai_unavailable" });
            default:
                return NotFound();
        }
    }

    private IActionResult TooManyAttempts(TimeSpan? retryAfter)
    {
        if (retryAfter is not null)
        {
            Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.Value.TotalSeconds)).ToString();
        }
        return StatusCode(StatusCodes.Status429TooManyRequests, new { message = HostingExtensions.TooManyAttemptsMessage });
    }
}
