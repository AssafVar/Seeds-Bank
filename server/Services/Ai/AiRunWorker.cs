using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Services.Ai;

// A Postgres session advisory lock: only one holder across every API instance. The lock lives as long as the
// connection of the context it was taken on, so the context is kept open (and owned) by this object.
public sealed class AiAdvisoryLock : IAsyncDisposable
{
    // Arbitrary, fixed for the app: "AI worker".
    public const long Key = 0x5EED_BA4C_A1_0001;

    private readonly AppDbContext _db;

    private AiAdvisoryLock(AppDbContext db) => _db = db;

    // Takes the lock on db's own connection, or returns null when another session holds it. A database that is not
    // Postgres (the in-memory test provider) has no such lock: the caller is the only worker by construction.
    public static async Task<AiAdvisoryLock?> TryAcquireAsync(AppDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsNpgsql()) return new AiAdvisoryLock(db);

        await db.Database.OpenConnectionAsync(ct);
        var taken = await db.Database.SqlQuery<bool>($"SELECT pg_try_advisory_lock({Key}) AS \"Value\"").SingleAsync(ct);
        if (taken) return new AiAdvisoryLock(db);

        await db.Database.CloseConnectionAsync();
        return null;
    }

    // False when the connection that holds the lock is gone (the lock went with it). A session lock lives exactly
    // as long as its connection, so a query that still works proves it is held.
    public async Task<bool> StillHeldAsync(CancellationToken ct)
    {
        if (!_db.Database.IsNpgsql()) return true;
        try
        {
            await _db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\"").ToListAsync(ct);
            return true;
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            return false;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_db.Database.IsNpgsql())
        {
            // Closing only returns the connection to the pool, still holding the lock: let go of it explicitly.
            try { await _db.Database.SqlQuery<bool>($"SELECT pg_advisory_unlock({Key}) AS \"Value\"").SingleAsync(); } catch { /* the lock goes with the connection */ }
            try { await _db.Database.CloseConnectionAsync(); } catch { /* ignore */ }
        }
        await _db.DisposeAsync();
    }
}

// The queue's one worker. Registered only when Ai:Enabled. Holds the advisory lock (so a second API instance never
// runs a second model call), then loops RunNextAsync until the app stops. Never lets an exception out of the loop.
public sealed class AiRunWorker : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly AiOptions _options;
    private readonly ILogger<AiRunWorker> _logger;

    public AiRunWorker(IServiceScopeFactory scopes, IOptions<AiOptions> options, ILogger<AiRunWorker> logger)
    {
        _scopes = scopes;
        _options = options.Value;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_options.Enabled) return;
        var poll = TimeSpan.FromSeconds(_options.PollSeconds);
        AiAdvisoryLock? held = null;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var handled = false;
                try
                {
                    if (held is not null && !await held.StillHeldAsync(stoppingToken))
                    {
                        await held.DisposeAsync();
                        held = null;
                    }
                    held ??= await TryTakeLockAsync(stoppingToken);
                    if (held is not null)
                    {
                        await NotifyAsync(stoppingToken);
                        using var scope = _scopes.CreateScope();
                        handled = await scope.ServiceProvider.GetRequiredService<AiRunProcessor>().RunNextAsync(stoppingToken);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    // The type only: the message of a provider or database exception can hold a prompt or an id.
                    _logger.LogWarning("AI worker step failed ({ErrorType})", ex.GetType().Name);
                }

                if (handled) continue;
                try { await Task.Delay(poll, stoppingToken); }
                catch (OperationCanceledException) { break; }
            }
        }
        finally
        {
            if (held is not null) await held.DisposeAsync();
        }
    }

    // Emails for runs that ended since the last step. A failure here never holds up the queue.
    private async Task NotifyAsync(CancellationToken ct)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            await scope.ServiceProvider.GetRequiredService<AiRunNotifier>().SendDueAsync(ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning("AI run emails failed ({ErrorType})", ex.GetType().Name);
        }
    }

    private async Task<AiAdvisoryLock?> TryTakeLockAsync(CancellationToken ct)
    {
        var scope = _scopes.CreateAsyncScope();
        // The lock owns a context of its own, outside the per-step scopes.
        var db = new AppDbContext(scope.ServiceProvider.GetRequiredService<DbContextOptions<AppDbContext>>());
        var taken = await AiAdvisoryLock.TryAcquireAsync(db, ct);
        await scope.DisposeAsync();
        if (taken is null) await db.DisposeAsync();
        return taken;
    }
}
