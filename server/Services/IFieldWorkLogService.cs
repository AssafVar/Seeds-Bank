using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public interface IFieldWorkLogService
{
    Task<WorkLogPageDto> GetByFieldAsync(string projectId, int fieldId, bool includeSubFields, int page, int pageSize);
    Task<FieldWorkLogDto?> CreateAsync(string projectId, int fieldId, FieldWorkLogRequest request);
    Task<bool> DeleteAsync(string projectId, int fieldId, int logId);
}
