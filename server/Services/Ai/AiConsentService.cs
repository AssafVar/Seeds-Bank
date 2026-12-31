using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Ai;

public enum AiConsentOutcome
{
    Done,
    NotFound,
    Disabled,
    VersionMismatch,
}

// What is stored for a user and whether it still counts.
public readonly record struct AiConsentState(bool Valid, int? StoredVersion);

public interface IAiConsentService
{
    Task<AiConsentState> GetAsync(string userId, CancellationToken ct);

    // The one check every AI action makes (start of a run, before every item, at write time): true only when the
    // stored consent matches the version AND the consent id the server needs now.
    Task<bool> HasValidConsentAsync(string userId, CancellationToken ct);

    // Grant (agreed) or withdraw (not agreed) for the caller's own account. Granting needs AI on and the current
    // required version; withdrawing always works.
    Task<AiConsentOutcome> SetAsync(string userId, bool agreed, int version, CancellationToken ct);
}

public class AiConsentService : IAiConsentService
{
    private readonly AppDbContext _db;
    private readonly AiOptions _options;
    private readonly TimeProvider _time;

    public AiConsentService(AppDbContext db, IOptions<AiOptions> options, TimeProvider time)
    {
        _db = db;
        _options = options.Value;
        _time = time;
    }

    public async Task<AiConsentState> GetAsync(string userId, CancellationToken ct)
    {
        var stored = await _db.Users.AsNoTracking()
            .Where(u => u.UserId == userId)
            .Select(u => new { u.AiConsentAt, u.AiConsentVersion, u.AiConsentNotice })
            .FirstOrDefaultAsync(ct);
        if (stored?.AiConsentAt is null || stored.AiConsentVersion is null) return new AiConsentState(false, null);

        var valid = stored.AiConsentVersion == AiHost.RequiredConsentVersion(_options)
            && string.Equals(stored.AiConsentNotice, AiHost.RequiredConsentId(_options), StringComparison.Ordinal);
        return new AiConsentState(valid, stored.AiConsentVersion);
    }

    // With AI off no consent counts (nothing may run on an old agreement).
    public async Task<bool> HasValidConsentAsync(string userId, CancellationToken ct) =>
        _options.Enabled && (await GetAsync(userId, ct)).Valid;

    public async Task<AiConsentOutcome> SetAsync(string userId, bool agreed, int version, CancellationToken ct)
    {
        if (agreed)
        {
            if (!_options.Enabled) return AiConsentOutcome.Disabled;
            if (version != AiHost.RequiredConsentVersion(_options)) return AiConsentOutcome.VersionMismatch;
        }

        // Lock order is always users first, then ai_runs and ai_run_items (the worker's write takes the user row
        // FOR SHARE first too), so a withdrawal and a write can never deadlock. One transaction, one commit.
        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null)
        {
            await _db.Database.ExecuteSqlAsync($"SELECT 1 FROM users WHERE \"userId\" = {userId} FOR UPDATE", ct);
        }
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId, ct);
        if (user is null) return AiConsentOutcome.NotFound;

        if (agreed)
        {
            user.AiConsentAt = _time.GetUtcNow().UtcDateTime;
            user.AiConsentVersion = (short)version;
            user.AiConsentNotice = AiHost.RequiredConsentId(_options);
        }
        else
        {
            user.AiConsentAt = null;
            user.AiConsentVersion = null;
            user.AiConsentNotice = null;
            // Withdrawing also cancels everything this user has queued, paused, waiting or running, in this same
            // SaveChanges. A plant being scored right now has its answer discarded by the worker at write time.
            // Suggestions already written stay (AC-24).
            await AiRunQueue.CancelActiveRunsAsync(_db, userId, AiErrorCodes.ConsentWithdrawn, _time.GetUtcNow().UtcDateTime, ct);
        }
        await _db.SaveChangesAsync(ct);
        if (tx is not null) await tx.CommitAsync(ct);
        return AiConsentOutcome.Done;
    }
}
