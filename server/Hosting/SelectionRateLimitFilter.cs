using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Options;

namespace SeedsBank.Server.Hosting;

// "SelectionPolicy": a per signed-in user limit on the two selection routes
// that read or write a whole population (the ranking and the bulk decision).
// The built-in rate limiter runs before authentication and can only partition
// by IP, so, like the account limit, this runs as a filter after it and
// partitions by the verified userId claim. It has its own budget: using it
// never spends a user's login or account allowance, and one user's use never
// touches another's.
public sealed class SelectionRateLimiter : IDisposable
{
    public const string PolicyName = "SelectionPolicy";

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

public class SelectionRateLimitFilter : IActionFilter
{
    private readonly SelectionRateLimiter _limiter;

    public SelectionRateLimitFilter(SelectionRateLimiter limiter) => _limiter = limiter;

    public void OnActionExecuting(ActionExecutingContext context)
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

    public void OnActionExecuted(ActionExecutedContext context) { }
}
