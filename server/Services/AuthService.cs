using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services;

public class AuthService : IAuthService
{
    private readonly AppDbContext _db;
    private readonly IJwtTokenService _jwtTokenService;
    private readonly ILoginThrottle _throttle;

    // One work factor for every hash, so signup and password change cannot drift apart.
    private const int BcryptWorkFactor = 11;

    public AuthService(AppDbContext db, IJwtTokenService jwtTokenService, ILoginThrottle throttle)
    {
        _db = db;
        _jwtTokenService = jwtTokenService;
        _throttle = throttle;
    }

    private static string HashPassword(string password) =>
        BCrypt.Net.BCrypt.HashPassword(password, workFactor: BcryptWorkFactor);

    public async Task<bool> SignupAsync(SignupRequest request)
    {
        var emailExists = await _db.Users.AnyAsync(u => u.Email == request.Email);
        if (emailExists)
        {
            return false;
        }

        var user = new User
        {
            // Always server-made: a client-chosen id could collide with, or reuse, another account's.
            UserId = User.NewUserId(),
            UserName = UserNameRules.Normalize(request.UserName),
            Email = request.Email,
            Password = HashPassword(request.Password),
        };

        _db.Users.Add(user);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException
            { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_users_email" })
        {
            // Lost a race on the same email: the same answer as the pre-check.
            _db.ChangeTracker.Clear();
            return false;
        }
        return true;
    }

    public async Task<LoginResponse?> LoginAsync(LoginRequest request)
    {
        var user = await _db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Email == request.Email);

        if (user is null || !BCrypt.Net.BCrypt.Verify(request.Password, user.Password))
        {
            return null;
        }

        return ToSession(user);
    }

    private LoginResponse ToSession(User user) => new()
    {
        UserId = user.UserId,
        UserName = user.UserName,
        Email = user.Email,
        Token = _jwtTokenService.GenerateToken(user),
        IsAdmin = user.IsAdmin,
    };

    public async Task<bool> UpdateProfileAsync(string userId, string? userName)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId);
        if (user is null)
        {
            return false;
        }

        user.UserName = UserNameRules.Normalize(userName);
        await _db.SaveChangesAsync();
        return true;
    }

    // Wrong guesses count against the same per-email throttle as login (keyed by the stored
    // email of the token's own user, never by request input), so a stolen token cannot
    // become an unlimited password oracle.
    public async Task<ChangePasswordResult> ChangePasswordAsync(string userId, string currentPassword, string newPassword)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId);
        if (user is null) return new(ChangePasswordOutcome.UserNotFound);

        var retryAfter = _throttle.GetRetryAfter(user.Email);
        if (retryAfter is not null) return new(ChangePasswordOutcome.Throttled, RetryAfter: retryAfter);

        if (!BCrypt.Net.BCrypt.Verify(currentPassword, user.Password))
        {
            _throttle.RecordFailure(user.Email);
            return new(ChangePasswordOutcome.WrongPassword);
        }
        _throttle.Reset(user.Email);

        if (BCrypt.Net.BCrypt.Verify(newPassword, user.Password)) return new(ChangePasswordOutcome.SameAsCurrent);

        user.Password = HashPassword(newPassword);
        // Every token issued so far stops working; the caller gets a fresh one.
        user.SecurityStamp = User.NewSecurityStamp();
        await _db.SaveChangesAsync();
        return new(ChangePasswordOutcome.Changed, ToSession(user));
    }

    // Order of checks: password, owns projects, last admin. Only the users row is removed:
    // nothing else references a user, and workers, varieties, news and site content are global.
    public async Task<DeleteAccountResult> DeleteAccountAsync(string userId, string password)
    {
        // Under Serializable, the loser of a race (two admins deleting themselves at once) gets a
        // serialization failure. Retry so it sees the committed state and gets a clean answer
        // (e.g. 409 last-admin) instead of a 500.
        const int maxAttempts = 3;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await DeleteAccountOnceAsync(userId, password);
            }
            catch (Exception ex) when (attempt < maxAttempts && IsSerializationFailure(ex))
            {
                _db.ChangeTracker.Clear();
            }
        }
    }

    private static bool IsSerializationFailure(Exception ex)
    {
        for (var e = (Exception?)ex; e is not null; e = e.InnerException)
        {
            if (e is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.SerializationFailure or Npgsql.PostgresErrorCodes.DeadlockDetected })
                return true;
        }
        return false;
    }

    private async Task<DeleteAccountResult> DeleteAccountOnceAsync(string userId, string password)
    {
        // Serializable on Postgres so two admins deleting themselves at once cannot both pass
        // the last-admin check. The in-memory test provider has no transactions.
        await using var tx = _db.Database.IsRelational()
            ? await _db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable)
            : null;

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId);
        if (user is null) return new(DeleteAccountOutcome.UserNotFound);

        var retryAfter = _throttle.GetRetryAfter(user.Email);
        if (retryAfter is not null) return new(DeleteAccountOutcome.Throttled, RetryAfter: retryAfter);

        if (!BCrypt.Net.BCrypt.Verify(password, user.Password))
        {
            _throttle.RecordFailure(user.Email);
            return new(DeleteAccountOutcome.WrongPassword);
        }
        _throttle.Reset(user.Email);

        var projectCount = await _db.Projects.CountAsync(p => p.UserId == userId);
        if (projectCount > 0) return new(DeleteAccountOutcome.OwnsProjects, projectCount);

        // IsAdmin comes from the row, not from the token.
        if (user.IsAdmin && !await _db.Users.AnyAsync(u => u.IsAdmin && u.UserId != userId))
        {
            return new(DeleteAccountOutcome.LastAdmin);
        }

        _db.Users.Remove(user);
        await _db.SaveChangesAsync();
        if (tx is not null) await tx.CommitAsync();
        return new(DeleteAccountOutcome.Deleted);
    }
}
