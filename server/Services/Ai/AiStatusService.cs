using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services.Ai;

public interface IAiStatusService
{
    Task<AiStatusDto> GetStatusAsync(string userId, CancellationToken ct);
}

public class AiStatusService : IAiStatusService
{
    private readonly AiOptions _options;
    private readonly IAiVisionClient _client;
    private readonly TimeProvider _time;
    private readonly IAiConsentService _consent;
    private readonly AppDbContext _db;

    public AiStatusService(IOptions<AiOptions> options, IAiVisionClient client, TimeProvider time, IAiConsentService consent, AppDbContext db)
    {
        _db = db;
        _options = options.Value;
        _client = client;
        _time = time;
        _consent = consent;
    }

    public async Task<AiStatusDto> GetStatusAsync(string userId, CancellationToken ct)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        var consent = await _consent.GetAsync(userId, ct);
        return new AiStatusDto
        {
            Enabled = _options.Enabled,
            // Only asked when AI is on; the client caches the answer for 30 s.
            Reachable = _options.Enabled && await _client.IsReachableAsync(ct),
            // True only when the stored consent matches the required version AND consent id (a changed provider
            // or host list makes it false again); the version shown is what the user last agreed to.
            Consent = consent.Valid,
            ConsentVersion = consent.StoredVersion,
            RequiredVersion = AiHost.RequiredConsentVersion(_options),
            DailyLimit = _options.DailyScorePlantsPerUser,
            // The caller's own plants the AI finished today (UTC day), the number the daily limit counts.
            UsedToday = (await AiRunQueue.UsageTodayAsync(_db, userId, now, ct)).Done,
            ResetsAt = DateTime.SpecifyKind(now.Date.AddDays(1), DateTimeKind.Utc),
        };
    }
}
