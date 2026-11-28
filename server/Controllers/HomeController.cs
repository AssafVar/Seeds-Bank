using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/home/{userId}")]
public class HomeController : OwnedResourceControllerBase
{
    private readonly IHomeService _homeService;

    public HomeController(IHomeService homeService)
    {
        _homeService = homeService;
    }

    // 200, 401, 403. No admin bypass: an admin gets their own summary only.
    [HttpGet]
    public async Task<IActionResult> GetSummary(string userId)
    {
        if (!IsCallerOwner(userId, out var forbidden)) return forbidden!;

        return Ok(await _homeService.GetSummaryAsync(userId));
    }
}
