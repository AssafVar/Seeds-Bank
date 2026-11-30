using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Hosting;

// A signed token is not enough: on every request the user must still exist and the token's
// security stamp must match the row. That makes a deleted account's token, and every token
// issued before a password change, stop working at once. The isAdmin claim is also replaced by the
// database value, so a demoted admin loses access immediately.
public static class UserTokenValidator
{
    public const string StampClaim = "stamp";
    public const string UserIdClaim = "userId";
    public const string AdminClaim = "isAdmin";

    public static async Task OnTokenValidated(TokenValidatedContext context)
    {
        var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
        if (context.Principal is null ||
            !await ValidateAsync(context.Principal, db, context.HttpContext.RequestAborted))
        {
            context.Fail("The token is no longer valid.");
        }
    }

    public static async Task<bool> ValidateAsync(ClaimsPrincipal principal, AppDbContext db, CancellationToken ct = default)
    {
        var userId = principal.FindFirstValue(UserIdClaim);
        var stamp = principal.FindFirstValue(StampClaim);
        if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(stamp)) return false;

        var row = await db.Users.AsNoTracking()
            .Where(u => u.UserId == userId)
            .Select(u => new { u.SecurityStamp, u.IsAdmin })
            .FirstOrDefaultAsync(ct);
        if (row is null || !SameStamp(stamp, row.SecurityStamp)) return false;

        foreach (var identity in principal.Identities)
        {
            foreach (var claim in identity.FindAll(AdminClaim).ToList()) identity.RemoveClaim(claim);
        }
        principal.Identities.First().AddClaim(new Claim(AdminClaim, row.IsAdmin ? "true" : "false"));
        return true;
    }

    private static bool SameStamp(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));
}
