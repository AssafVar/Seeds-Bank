using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// The read-only "prepare for offline" bundle of one population. Scoped by project like every service; null
// means the population is not in this project.
public interface IOfflineBundleService
{
    Task<OfflineBundleDto?> GetBundleAsync(string projectId, int populationId, int page, int pageSize);
}
