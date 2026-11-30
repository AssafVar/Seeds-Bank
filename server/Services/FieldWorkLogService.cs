using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services;

public class FieldWorkLogService : IFieldWorkLogService
{
    public const int MaxNoteLength = 500;
    // page * pageSize stays far below int.MaxValue.
    public const int MaxPage = 10000;
    public const int MaxPageSize = 50;
    private const double MaxHoursPerEntry = 24;
    private static readonly DateTime MinWorkDate = new(2000, 1, 1);

    private readonly AppDbContext _db;

    public FieldWorkLogService(AppDbContext db)
    {
        _db = db;
    }

    // The journal: newest first, paged, with totals over every matching log.
    // A field outside the project (or none) gives an empty page, the same as a
    // field with no logs.
    public async Task<WorkLogPageDto> GetByFieldAsync(string projectId, int fieldId, bool includeSubFields, int page, int pageSize)
    {
        page = Math.Clamp(page, 1, MaxPage);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);

        var result = new WorkLogPageDto { Page = page, PageSize = pageSize };
        var fieldInProject = await _db.Fields.AsNoTracking()
            .AnyAsync(f => f.Id == fieldId && f.ProjectId == projectId);
        if (!fieldInProject)
        {
            return result;
        }

        // Sub-fields count only when they are in this project too, whatever
        // their ParentFieldId says.
        var logs = _db.FieldWorkLogs.AsNoTracking()
            .Where(l => l.Field.ProjectId == projectId
                && (l.FieldId == fieldId || (includeSubFields && l.Field.ParentFieldId == fieldId)));

        result.TotalCount = await logs.CountAsync();
        result.TotalHours = await logs.SumAsync(l => l.HoursWorked);
        result.TotalCost = await logs.SumAsync(l => l.HoursWorked * l.HourlyRateAtEntry);
        result.Items = await logs
            .OrderByDescending(l => l.WorkDate).ThenByDescending(l => l.CreatedAt).ThenByDescending(l => l.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(l => new FieldWorkLogDto
            {
                Id = l.Id,
                FieldId = l.FieldId,
                FieldName = l.Field.Name,
                WorkerId = l.WorkerId,
                WorkerName = l.Worker.Name,
                WorkDate = l.WorkDate,
                HoursWorked = l.HoursWorked,
                HourlyRateAtEntry = l.HourlyRateAtEntry,
                Cost = l.HoursWorked * l.HourlyRateAtEntry,
                Note = l.Note,
                CreatedAt = l.CreatedAt,
            })
            .ToListAsync();
        return result;
    }

    public async Task<FieldWorkLogDto?> CreateAsync(string projectId, int fieldId, FieldWorkLogRequest request)
    {
        var field = await _db.Fields.FirstOrDefaultAsync(f => f.Id == fieldId && f.ProjectId == projectId);
        if (field is null)
        {
            return null;
        }

        var worker = await _db.Workers.FirstOrDefaultAsync(w => w.Id == request.WorkerId);
        if (worker is null)
        {
            throw new ArgumentException("Worker not found.");
        }
        // Also rejects NaN and Infinity: neither passes a range check.
        if (!double.IsFinite(request.HoursWorked) || request.HoursWorked is <= 0 or > MaxHoursPerEntry)
        {
            throw new ArgumentException($"Hours worked must be above 0 and at most {MaxHoursPerEntry}.");
        }
        if (request.WorkDate.Date < MinWorkDate || request.WorkDate.Date > DateTime.UtcNow.Date.AddYears(1))
        {
            throw new ArgumentException("Work date must be between 2000-01-01 and one year from today.");
        }

        // Stored verbatim (no HTML handling here: the client renders text only).
        var note = request.Note?.Trim();
        if (string.IsNullOrEmpty(note))
        {
            note = null;
        }
        else if (note.Length > MaxNoteLength)
        {
            throw new ArgumentException($"Note cannot be longer than {MaxNoteLength} characters.");
        }

        var log = new FieldWorkLog
        {
            FieldId = fieldId,
            WorkerId = worker.Id,
            WorkDate = request.WorkDate,
            HoursWorked = request.HoursWorked,
            HourlyRateAtEntry = worker.HourlyRate,
            Note = note,
            CreatedAt = DateTime.UtcNow,
        };

        _db.FieldWorkLogs.Add(log);
        await _db.SaveChangesAsync();

        log.Worker = worker;
        log.Field = field;
        return ToDto(log);
    }

    public async Task<bool> DeleteAsync(string projectId, int fieldId, int logId)
    {
        var log = await _db.FieldWorkLogs
            .FirstOrDefaultAsync(l => l.Id == logId && l.FieldId == fieldId && l.Field.ProjectId == projectId);
        if (log is null)
        {
            return false;
        }

        _db.FieldWorkLogs.Remove(log);
        await _db.SaveChangesAsync();
        return true;
    }

    private static FieldWorkLogDto ToDto(FieldWorkLog log) => new()
    {
        Id = log.Id,
        FieldId = log.FieldId,
        WorkerId = log.WorkerId,
        FieldName = log.Field.Name,
        WorkerName = log.Worker.Name,
        WorkDate = log.WorkDate,
        HoursWorked = log.HoursWorked,
        HourlyRateAtEntry = log.HourlyRateAtEntry,
        Cost = log.HoursWorked * log.HourlyRateAtEntry,
        Note = log.Note,
        CreatedAt = log.CreatedAt,
    };
}
