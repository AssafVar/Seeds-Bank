using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// Cross-project field reads for /app/fields and the project Fields tab.
// Owner-only, no admin bypass. A projectId narrows the read to one project:
// another user's project gives the same 404 as one that does not exist.
[ApiController]
[Authorize]
[Route("api/users/{userId}")]
public class FieldBoardController : OwnedResourceControllerBase
{
    // Longer ids are answered 400 by model validation before any lookup.
    public const int MaxProjectIdLength = 200;

    private readonly IFieldBoardService _board;

    public FieldBoardController(IFieldBoardService board, IProjectsService projectsService)
        : base(projectsService)
    {
        _board = board;
    }

    // 200, 401, 403, 404. pageSize is clamped to 1..50.
    [HttpGet("fields")]
    public async Task<IActionResult> GetBoard(string userId, [FromQuery, StringLength(MaxProjectIdLength)] string? projectId = null,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 20)
    {
        if (await RejectAsync(userId, projectId) is { } rejected) return rejected;

        return Ok(await _board.GetBoardAsync(userId, projectId, page, pageSize));
    }

    // 200, 401, 403, 404. limit is clamped to 1..10.
    [HttpGet("work-logs")]
    public async Task<IActionResult> GetRecentWorkLogs(string userId, [FromQuery, StringLength(MaxProjectIdLength)] string? projectId = null, [FromQuery] int limit = 10)
    {
        if (await RejectAsync(userId, projectId) is { } rejected) return rejected;

        return Ok(await _board.GetRecentWorkLogsAsync(userId, projectId, limit));
    }

    private async Task<IActionResult?> RejectAsync(string userId, string? projectId)
    {
        if (projectId is null) return IsCallerOwner(userId, out var forbidden) ? null : forbidden;
        return await RejectUnlessOwnedProjectAsync(userId, projectId);
    }
}
