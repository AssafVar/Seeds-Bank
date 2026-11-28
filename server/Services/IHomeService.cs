using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public interface IHomeService
{
    // The caller's own projects only; the controller has already checked that
    // userId is the caller.
    Task<HomeSummaryDto> GetSummaryAsync(string userId);
}
