using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Options;

namespace SeedsBank.Server.Hosting;

// The selection limit: a per signed-in user limit on the two selection routes
// that read or write a whole population (the ranking and the bulk decision).
// The built-in rate limiter runs before authentication and can only partition
// by IP, so, like the account limit, this runs as a filter after it and
// partitions by the verified userId claim. It has its own budget: using it
// never spends a user's login or account allowance, and one user's use never
// touches another's.
public sealed class SelectionRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public SelectionRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.SelectionPermitLimit,
                Window = TimeSpan.FromSeconds(o.SelectionWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// A second, looser budget for the single decision PUT and DELETE, so normal
// triage never hits it while churn that would get around the bulk limit still
// does. Separate from the ranking/bulk budget in both directions.
public sealed class DecisionWriteRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public DecisionWriteRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.DecisionWritePermitLimit,
                Window = TimeSpan.FromSeconds(o.DecisionWriteWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// The seed write limits: two per-user budgets, separate from the login,
// account and selection ones. Heavy: Mark selfed, bulk counts (and sowing).
public sealed class SeedHeavyRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public SeedHeavyRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.SeedHeavyPermitLimit,
                Window = TimeSpan.FromSeconds(o.SeedHeavyWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// Light: every other seed write.
public sealed class SeedLightRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public SeedLightRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.SeedLightPermitLimit,
                Window = TimeSpan.FromSeconds(o.SeedLightWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// Plant photo writes: upload (which re-encodes), edit and delete.
public sealed class PhotoWriteRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public PhotoWriteRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.PhotoWritePermitLimit,
                Window = TimeSpan.FromSeconds(o.PhotoWriteWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

public abstract class UserRateLimitFilterBase : IActionFilter
{
    private readonly Func<string, RateLimitLease> _acquire;

    protected UserRateLimitFilterBase(Func<string, RateLimitLease> acquire) => _acquire = acquire;

    public void OnActionExecuting(ActionExecutingContext context)
    {
        var userId = context.HttpContext.User.FindFirstValue(UserTokenValidator.UserIdClaim);
        if (userId is null) return; // the action answers 401 itself

        using var lease = _acquire(userId);
        if (lease.IsAcquired) return;

        if (lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
        {
            context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
        }
        context.Result = new ObjectResult(new { message = HostingExtensions.TooManyAttemptsMessage })
        {
            StatusCode = StatusCodes.Status429TooManyRequests,
        };
    }

    public void OnActionExecuted(ActionExecutedContext context) { }
}

public class SelectionRateLimitFilter : UserRateLimitFilterBase
{
    public SelectionRateLimitFilter(SelectionRateLimiter limiter) : base(limiter.Acquire) { }
}

public class DecisionWriteRateLimitFilter : UserRateLimitFilterBase
{
    public DecisionWriteRateLimitFilter(DecisionWriteRateLimiter limiter) : base(limiter.Acquire) { }
}

public class SeedHeavyRateLimitFilter : UserRateLimitFilterBase
{
    public SeedHeavyRateLimitFilter(SeedHeavyRateLimiter limiter) : base(limiter.Acquire) { }
}

public class SeedLightRateLimitFilter : UserRateLimitFilterBase
{
    public SeedLightRateLimitFilter(SeedLightRateLimiter limiter) : base(limiter.Acquire) { }
}

// A resource filter, not an action filter: it must answer 429 BEFORE the multipart
// body is read and bound, so a flood of uploads costs no buffering.
public class PhotoWriteRateLimitFilter : IResourceFilter
{
    private readonly PhotoWriteRateLimiter _limiter;

    public PhotoWriteRateLimitFilter(PhotoWriteRateLimiter limiter) => _limiter = limiter;

    public void OnResourceExecuting(ResourceExecutingContext context)
    {
        var userId = context.HttpContext.User.FindFirstValue(UserTokenValidator.UserIdClaim);
        if (userId is null) return; // the action answers 401 itself

        using var lease = _limiter.Acquire(userId);
        if (lease.IsAcquired) return;

        if (lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
        {
            context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
        }
        context.Result = new ObjectResult(new { message = HostingExtensions.TooManyAttemptsMessage })
        {
            StatusCode = StatusCodes.Status429TooManyRequests,
        };
    }

    public void OnResourceExecuted(ResourceExecutedContext context) { }
}
