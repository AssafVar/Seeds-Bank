using Microsoft.Extensions.Options;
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

    public AiStatusService(IOptions<AiOptions> options, IAiVisionClient client, TimeProvider time)
    {
        _options = options.Value;
        _client = client;
        _time = time;
    }

    public async Task<AiStatusDto> GetStatusAsync(string userId, CancellationToken ct)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        return new AiStatusDto
        {
            Enabled = _options.Enabled,
            // Only asked when AI is on; the client caches the answer for 30 s.
            Reachable = _options.Enabled && await _client.IsReachableAsync(ct),
            Consent = false,
            ConsentVersion = null,
            RequiredVersion = AiHost.RequiredConsentVersion(_options),
            DailyLimit = _options.DailyScorePlantsPerUser,
            UsedToday = 0,
            ResetsAt = DateTime.SpecifyKind(now.Date.AddDays(1), DateTimeKind.Utc),
        };
    }
}
