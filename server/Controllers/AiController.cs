using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Controllers;

// Account-level AI routes: the caller is always the JWT's userId claim, never a route or body value.
[ApiController]
[Authorize]
[Route("api/ai")]
public class AiController : ControllerBase
{
    private readonly IAiStatusService _status;

    public AiController(IAiStatusService status)
    {
        _status = status;
    }

    // 200, 401, 429.
    [HttpGet("status")]
    [ServiceFilter(typeof(AiRateLimitFilter))]
    public async Task<IActionResult> GetStatus(CancellationToken ct)
    {
        var userId = User.FindFirst(UserTokenValidator.UserIdClaim)?.Value;
        if (string.IsNullOrEmpty(userId)) return Unauthorized();

        return Ok(await _status.GetStatusAsync(userId, ct));
    }
}
