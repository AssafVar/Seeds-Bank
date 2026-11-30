using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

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
            return Unauthorized("Wrong username or password!, please try again.");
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

    private IActionResult TooManyAttempts(TimeSpan? retryAfter)
    {
        if (retryAfter is not null)
        {
            Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.Value.TotalSeconds)).ToString();
        }
        return StatusCode(StatusCodes.Status429TooManyRequests, new { message = HostingExtensions.TooManyAttemptsMessage });
    }
}
