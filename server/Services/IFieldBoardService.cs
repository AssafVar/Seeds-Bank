using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public interface IFieldBoardService
{
    // The caller's own projects only (one of them when projectId is set); the
    // controller has already checked the caller and the project. `today` is
    // the UTC calendar date unless a test passes one.
    Task<FieldBoardDto> GetBoardAsync(string userId, string? projectId, int page, int pageSize, DateTime? today = null);

    Task<List<RecentWorkLogDto>> GetRecentWorkLogsAsync(string userId, string? projectId, int limit);
}
