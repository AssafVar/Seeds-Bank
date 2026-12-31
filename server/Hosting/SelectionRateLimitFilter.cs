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

// Plant photo budgets, per signed-in user: uploads (each one is a decode) and edit/delete.
public sealed class PhotoUploadRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public PhotoUploadRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.PhotoUploadPermitLimit,
                Window = TimeSpan.FromSeconds(o.PhotoUploadWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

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

// Photo links and (later) the offline bundle: a looser per-user budget than a write, because scrolling a long
// list asks for links again and again.
public sealed class OfflineRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public OfflineRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.OfflinePermitLimit,
                Window = TimeSpan.FromSeconds(o.OfflineWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// AI routes, per signed-in user. Its own budget, like the others.
public sealed class AiRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public AiRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.AiPermitLimit,
                Window = TimeSpan.FromSeconds(o.AiWindowSeconds),
                QueueLimit = 0,
            }));
    }

    public RateLimitLease Acquire(string userId) => _limiter.AttemptAcquire(userId);

    public void Dispose() => _limiter.Dispose();
}

// Starting or retrying an AI run (each can queue minutes of CPU work), per signed-in user. Its own budget.
public sealed class AiStartRateLimiter : IDisposable
{
    private readonly PartitionedRateLimiter<string> _limiter;

    public AiStartRateLimiter(IOptions<RateLimitOptions> options)
    {
        var o = options.Value;
        _limiter = PartitionedRateLimiter.Create<string, string>(userId =>
            RateLimitPartition.GetFixedWindowLimiter(userId, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = o.AiStartPermitLimit,
                Window = TimeSpan.FromSeconds(o.AiStartWindowSeconds),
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

public class AiRateLimitFilter : UserRateLimitFilterBase
{
    public AiRateLimitFilter(AiRateLimiter limiter) : base(limiter.Acquire) { }
}

public class AiStartRateLimitFilter : UserRateLimitFilterBase
{
    public AiStartRateLimitFilter(AiStartRateLimiter limiter) : base(limiter.Acquire) { }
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

// Resource filters, not action filters: they must answer 429 BEFORE the multipart
// body is read and bound, so a flood of uploads costs no buffering.
public abstract class PhotoRateLimitFilterBase : IResourceFilter
{
    private readonly Func<string, RateLimitLease> _acquire;

    protected PhotoRateLimitFilterBase(Func<string, RateLimitLease> acquire) => _acquire = acquire;

    public void OnResourceExecuting(ResourceExecutingContext context)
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

    public void OnResourceExecuted(ResourceExecutedContext context) { }
}

public class PhotoWriteRateLimitFilter : PhotoRateLimitFilterBase
{
    public PhotoWriteRateLimitFilter(PhotoWriteRateLimiter limiter) : base(limiter.Acquire) { }
}

public class PhotoUploadRateLimitFilter : PhotoRateLimitFilterBase
{
    public PhotoUploadRateLimitFilter(PhotoUploadRateLimiter limiter) : base(limiter.Acquire) { }
}

public class OfflineRateLimitFilter : PhotoRateLimitFilterBase
{
    public OfflineRateLimitFilter(OfflineRateLimiter limiter) : base(limiter.Acquire) { }
}

// The upload's body cap, answered before the form is read. Kestrel enforces [RequestSizeLimit] too, but MVC's
// form binder turns that failure into a generic 400 validation error, so a declared length over the cap is
// refused here with the 413 the client expects.
public class PhotoBodySizeFilter : IResourceFilter
{
    // The slowest upload we wait for: a client that sends less than 5 KB a second (after a 10 s grace) is cut off,
    // so a slow-loris cannot hold a connection and a decode slot for minutes. Kestrel's own default is 240 B/s.
    // Set per request, only on this route; a phone on a poor but working connection (20 KB/s and up) is fine.
    // Limits of this control: it is Kestrel's. A reverse proxy in front of the app needs its own request-body
    // timeout (and buffering limits), or it holds slow clients open before Kestrel sees them; and HTTP/2 ignores
    // the setting (the feature is absent or refuses it), so there the proxy's timeout is the only floor.
    internal const double MinBytesPerSecond = 5_120;
    internal static readonly TimeSpan MinRateGrace = TimeSpan.FromSeconds(10);

    public void OnResourceExecuting(ResourceExecutingContext context)
    {
        // Null on a server without the feature (the in-process test server); Kestrel has it.
        var rate = context.HttpContext.Features.Get<Microsoft.AspNetCore.Server.Kestrel.Core.Features.IHttpMinRequestBodyDataRateFeature>();
        if (rate is not null)
        {
            try
            {
                rate.MinDataRate = new Microsoft.AspNetCore.Server.Kestrel.Core.MinDataRate(MinBytesPerSecond, MinRateGrace);
            }
            catch (NotSupportedException)
            {
                // A protocol that cannot change the floor per request keeps Kestrel's own default.
            }
        }

        if (context.HttpContext.Request.ContentLength > Controllers.PlantPhotosController.MaxBody)
        {
            context.Result = new ObjectResult(new { message = "That picture is too big. Use one under 8 MB.", code = "file_too_large" })
            {
                StatusCode = StatusCodes.Status413PayloadTooLarge,
            };
        }
    }

    public void OnResourceExecuted(ResourceExecutedContext context) { }
}
