using Moq;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Services;

public class AuthServiceTests
{
    private static (AuthService service, Mock<IJwtTokenService> jwt) MakeService(Data.AppDbContext db, Hosting.ILoginThrottle? throttle = null)
    {
        var jwt = new Mock<IJwtTokenService>();
        jwt.Setup(j => j.GenerateToken(It.IsAny<User>())).Returns("fake-jwt-token");
        throttle ??= new Hosting.LoginThrottle(Microsoft.Extensions.Options.Options.Create(new Hosting.LoginThrottleOptions()), TimeProvider.System);
        return (new AuthService(db, jwt.Object, throttle), jwt);
    }

    private static async Task<User> SignedUpAsync(Data.AppDbContext db, AuthService service, string email = "casey@example.com", string password = "hunter22", bool admin = false)
    {
        await service.SignupAsync(new SignupRequest { Email = email, Password = password });
        var user = db.Users.Single(u => u.Email == email);
        if (admin)
        {
            user.IsAdmin = true;
            await db.SaveChangesAsync();
        }
        return user;
    }

    private static void AddProject(Data.AppDbContext db, string userId, string projectId = "p1")
    {
        db.Projects.Add(new Project { ProjectId = projectId, UserId = userId, ProjectName = "P", PlantType = "Tomato" });
        db.SaveChanges();
    }

    [Fact]
    public async Task SignupAsync_creates_a_user_with_a_hashed_password()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        var success = await service.SignupAsync(new SignupRequest { Email = "casey@example.com", Password = "hunter22" });

        Assert.True(success);
        var stored = db.Users.Single();
        Assert.NotEqual("hunter22", stored.Password);
        Assert.True(BCrypt.Net.BCrypt.Verify("hunter22", stored.Password));
    }

    [Fact]
    public async Task SignupAsync_rejects_a_duplicate_email()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        await service.SignupAsync(new SignupRequest { Email = "casey@example.com", Password = "hunter22" });

        var success = await service.SignupAsync(new SignupRequest { Email = "casey@example.com", Password = "different1" });

        Assert.False(success);
        Assert.Single(db.Users);
    }

    [Fact]
    public async Task LoginAsync_returns_a_token_for_correct_credentials()
    {
        using var db = TestDbContextFactory.Create();
        var (service, jwt) = MakeService(db);
        await service.SignupAsync(new SignupRequest { UserName = "Casey", Email = "casey@example.com", Password = "hunter22" });

        var response = await service.LoginAsync(new LoginRequest { Email = "casey@example.com", Password = "hunter22" });

        Assert.NotNull(response);
        Assert.Equal(db.Users.Single().UserId, response!.UserId);
        Assert.Equal("fake-jwt-token", response.Token);
        jwt.Verify(j => j.GenerateToken(It.Is<User>(u => u.Email == "casey@example.com")), Times.Once);
    }

    [Fact]
    public async Task LoginAsync_returns_null_for_an_incorrect_password()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        await service.SignupAsync(new SignupRequest { Email = "casey@example.com", Password = "hunter22" });

        var response = await service.LoginAsync(new LoginRequest { Email = "casey@example.com", Password = "wrong-password" });

        Assert.Null(response);
    }

    [Fact]
    public async Task LoginAsync_returns_null_for_an_unknown_email()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        var response = await service.LoginAsync(new LoginRequest { Email = "nobody@example.com", Password = "hunter22" });

        Assert.Null(response);
    }

    [Fact]
    public async Task UpdateProfileAsync_updates_the_user_name()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        await service.SignupAsync(new SignupRequest { Email = "casey@example.com", Password = "hunter22" });

        var success = await service.UpdateProfileAsync(db.Users.Single().UserId, "New Name");

        Assert.True(success);
        Assert.Equal("New Name", db.Users.Single().UserName);
    }

    [Fact]
    public async Task UpdateProfileAsync_returns_false_for_a_missing_user()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        Assert.False(await service.UpdateProfileAsync("missing", "New Name"));
    }

    // ---- signup ----

    [Fact]
    public async Task SignupAsync_makes_the_userId_on_the_server_and_each_one_is_different()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        await service.SignupAsync(new SignupRequest { Email = "a@example.com", Password = "hunter22" });
        await service.SignupAsync(new SignupRequest { Email = "b@example.com", Password = "hunter22" });

        var ids = db.Users.Select(u => u.UserId).ToList();
        Assert.Equal(2, ids.Distinct().Count());
        Assert.All(ids, id => Assert.Matches("^[A-Za-z0-9_-]{22}$", id));
    }

    [Fact]
    public async Task SignupAsync_gives_each_account_its_own_security_stamp()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        await service.SignupAsync(new SignupRequest { Email = "a@example.com", Password = "hunter22" });
        await service.SignupAsync(new SignupRequest { Email = "b@example.com", Password = "hunter22" });

        var stamps = db.Users.Select(u => u.SecurityStamp).ToList();
        Assert.All(stamps, st => Assert.False(string.IsNullOrEmpty(st)));
        Assert.Equal(2, stamps.Distinct().Count());
    }

    [Fact]
    public async Task SignupAsync_trims_the_user_name_and_stores_a_blank_one_as_null()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        await service.SignupAsync(new SignupRequest { UserName = "  Casey  ", Email = "a@example.com", Password = "hunter22" });
        await service.SignupAsync(new SignupRequest { UserName = "   ", Email = "b@example.com", Password = "hunter22" });

        Assert.Equal("Casey", db.Users.Single(u => u.Email == "a@example.com").UserName);
        Assert.Null(db.Users.Single(u => u.Email == "b@example.com").UserName);
    }

    [Fact]
    public async Task LoginAsync_still_accepts_an_old_short_password()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        // Created before the 8-character rule: it was hashed the same way.
        db.Users.Add(new User { UserId = "old", Email = "old@example.com", Password = BCrypt.Net.BCrypt.HashPassword("abc123", workFactor: 4) });
        await db.SaveChangesAsync();

        var response = await service.LoginAsync(new LoginRequest { Email = "old@example.com", Password = "abc123" });

        Assert.NotNull(response);
    }

    [Fact]
    public async Task UpdateProfileAsync_trims_the_name()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var user = await SignedUpAsync(db, service);

        await service.UpdateProfileAsync(user.UserId, "  Sam  ");

        Assert.Equal("Sam", db.Users.Single().UserName);
    }

    // ---- change password ----

    [Fact]
    public async Task ChangePasswordAsync_sets_the_new_password_rotates_the_stamp_and_returns_a_fresh_session()
    {
        using var db = TestDbContextFactory.Create();
        var (service, jwt) = MakeService(db);
        var user = await SignedUpAsync(db, service);
        var oldStamp = user.SecurityStamp;

        var result = await service.ChangePasswordAsync(user.UserId, "hunter22", "better-pass1");

        Assert.Equal(ChangePasswordOutcome.Changed, result.Outcome);
        var stored = db.Users.Single();
        Assert.True(BCrypt.Net.BCrypt.Verify("better-pass1", stored.Password));
        Assert.False(BCrypt.Net.BCrypt.Verify("hunter22", stored.Password));
        Assert.NotEqual(oldStamp, stored.SecurityStamp);
        Assert.Equal("fake-jwt-token", result.Session!.Token);
        Assert.Equal(user.UserId, result.Session.UserId);
        Assert.Equal("casey@example.com", result.Session.Email);
        // The token is made after the stamp changed.
        jwt.Verify(j => j.GenerateToken(It.Is<User>(u => u.SecurityStamp == stored.SecurityStamp)), Times.Once);
    }

    [Fact]
    public async Task ChangePasswordAsync_uses_the_same_bcrypt_work_factor_as_signup()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var user = await SignedUpAsync(db, service);
        var signupHash = user.Password;

        await service.ChangePasswordAsync(user.UserId, "hunter22", "better-pass1");

        Assert.StartsWith("$2a$11$", signupHash);
        Assert.StartsWith("$2a$11$", db.Users.Single().Password);
    }

    [Fact]
    public async Task ChangePasswordAsync_refuses_a_wrong_current_password_and_changes_nothing()
    {
        using var db = TestDbContextFactory.Create();
        var (service, jwt) = MakeService(db);
        var user = await SignedUpAsync(db, service);
        var (hash, stamp) = (user.Password, user.SecurityStamp);

        var result = await service.ChangePasswordAsync(user.UserId, "not-it", "better-pass1");

        Assert.Equal(ChangePasswordOutcome.WrongPassword, result.Outcome);
        Assert.Null(result.Session);
        Assert.Equal(hash, db.Users.Single().Password);
        Assert.Equal(stamp, db.Users.Single().SecurityStamp);
    }

    [Fact]
    public async Task ChangePasswordAsync_refuses_the_same_password()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var user = await SignedUpAsync(db, service);
        var (hash, stamp) = (user.Password, user.SecurityStamp);

        var result = await service.ChangePasswordAsync(user.UserId, "hunter22", "hunter22");

        Assert.Equal(ChangePasswordOutcome.SameAsCurrent, result.Outcome);
        Assert.Equal(hash, db.Users.Single().Password);
        Assert.Equal(stamp, db.Users.Single().SecurityStamp);
    }

    [Fact]
    public async Task ChangePasswordAsync_reports_a_missing_user()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        var result = await service.ChangePasswordAsync("ghost", "hunter22", "better-pass1");

        Assert.Equal(ChangePasswordOutcome.UserNotFound, result.Outcome);
    }

    [Fact]
    public async Task ChangePasswordAsync_only_touches_the_callers_own_row()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service, "a@example.com");
        var b = await SignedUpAsync(db, service, "b@example.com");
        var (bHash, bStamp) = (b.Password, b.SecurityStamp);

        await service.ChangePasswordAsync(a.UserId, "hunter22", "better-pass1");

        var bAfter = db.Users.Single(u => u.UserId == b.UserId);
        Assert.Equal(bHash, bAfter.Password);
        Assert.Equal(bStamp, bAfter.SecurityStamp);
    }

    [Fact]
    public async Task ChangePasswordAsync_shares_the_login_throttle_after_too_many_wrong_guesses()
    {
        using var db = TestDbContextFactory.Create();
        var throttle = new Hosting.LoginThrottle(
            Microsoft.Extensions.Options.Options.Create(new Hosting.LoginThrottleOptions()), TimeProvider.System);
        var (service, _) = MakeService(db, throttle);
        var user = await SignedUpAsync(db, service);
        var max = new Hosting.LoginThrottleOptions().MaxFailures;

        for (var i = 0; i < max; i++)
        {
            Assert.Equal(ChangePasswordOutcome.WrongPassword, (await service.ChangePasswordAsync(user.UserId, "nope", "better-pass1")).Outcome);
        }
        var hash = db.Users.Single().Password;

        // Even the right current password is refused until the backoff passes ...
        var blocked = await service.ChangePasswordAsync(user.UserId, "hunter22", "better-pass1");
        Assert.Equal(ChangePasswordOutcome.Throttled, blocked.Outcome);
        Assert.True(blocked.RetryAfter > TimeSpan.Zero);
        Assert.Equal(hash, db.Users.Single().Password);
        // ... and the same counter blocks login for that email.
        Assert.NotNull(throttle.GetRetryAfter("casey@example.com"));
    }

    [Fact]
    public async Task ChangePasswordAsync_success_resets_the_throttle_counter()
    {
        using var db = TestDbContextFactory.Create();
        var throttle = new Mock<Hosting.ILoginThrottle>();
        var (service, _) = MakeService(db, throttle.Object);
        var user = await SignedUpAsync(db, service);

        await service.ChangePasswordAsync(user.UserId, "hunter22", "better-pass1");

        throttle.Verify(t => t.Reset("casey@example.com"), Times.AtLeastOnce);
        throttle.Verify(t => t.RecordFailure(It.IsAny<string>()), Times.Never);
    }

    // ---- delete account ----

    [Fact]
    public async Task DeleteAccountAsync_removes_only_that_user()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service, "a@example.com");
        var b = await SignedUpAsync(db, service, "b@example.com");
        AddProject(db, b.UserId, "b-project");

        var result = await service.DeleteAccountAsync(a.UserId, "hunter22");

        Assert.Equal(DeleteAccountOutcome.Deleted, result.Outcome);
        Assert.Equal(b.UserId, db.Users.Single().UserId);
        Assert.Equal("b-project", db.Projects.Single().ProjectId);
    }

    [Fact]
    public async Task DeleteAccountAsync_leaves_the_global_tables_alone()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service);
        db.Workers.Add(new Worker { Name = "W" });
        db.VegetableVarieties.Add(new VegetableVariety { Name = "Roma" });
        db.NewsPosts.Add(new NewsPost { Title = "T", Body = "C" });
        await db.SaveChangesAsync();

        await service.DeleteAccountAsync(a.UserId, "hunter22");

        Assert.Empty(db.Users);
        Assert.Single(db.Workers);
        Assert.Single(db.VegetableVarieties);
        Assert.Single(db.NewsPosts);
    }

    [Fact]
    public async Task DeleteAccountAsync_refuses_while_the_user_owns_projects_and_removes_nothing()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service);
        AddProject(db, a.UserId, "p1");
        AddProject(db, a.UserId, "p2");
        AddProject(db, a.UserId, "p3");

        var result = await service.DeleteAccountAsync(a.UserId, "hunter22");

        Assert.Equal(DeleteAccountOutcome.OwnsProjects, result.Outcome);
        Assert.Equal(3, result.ProjectCount);
        Assert.Single(db.Users);
        Assert.Equal(3, db.Projects.Count());
    }

    [Fact]
    public async Task DeleteAccountAsync_only_counts_the_callers_own_projects()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service, "a@example.com");
        var b = await SignedUpAsync(db, service, "b@example.com");
        AddProject(db, b.UserId);

        var result = await service.DeleteAccountAsync(a.UserId, "hunter22");

        Assert.Equal(DeleteAccountOutcome.Deleted, result.Outcome);
    }

    [Fact]
    public async Task DeleteAccountAsync_refuses_a_wrong_password_and_keeps_the_account()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service);

        var result = await service.DeleteAccountAsync(a.UserId, "wrong");

        Assert.Equal(DeleteAccountOutcome.WrongPassword, result.Outcome);
        Assert.Single(db.Users);
    }

    [Fact]
    public async Task DeleteAccountAsync_checks_the_password_before_telling_how_many_projects_there_are()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var a = await SignedUpAsync(db, service);
        AddProject(db, a.UserId);

        var result = await service.DeleteAccountAsync(a.UserId, "wrong");

        Assert.Equal(DeleteAccountOutcome.WrongPassword, result.Outcome);
        Assert.Equal(0, result.ProjectCount);
    }

    [Fact]
    public async Task DeleteAccountAsync_reports_a_missing_user()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);

        Assert.Equal(DeleteAccountOutcome.UserNotFound, (await service.DeleteAccountAsync("ghost", "hunter22")).Outcome);
    }

    [Fact]
    public async Task DeleteAccountAsync_refuses_the_only_admin()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var admin = await SignedUpAsync(db, service, "admin@example.com", admin: true);
        await SignedUpAsync(db, service, "plain@example.com");

        var result = await service.DeleteAccountAsync(admin.UserId, "hunter22");

        Assert.Equal(DeleteAccountOutcome.LastAdmin, result.Outcome);
        Assert.Equal(2, db.Users.Count());
    }

    [Fact]
    public async Task DeleteAccountAsync_lets_an_admin_go_when_another_admin_exists()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var first = await SignedUpAsync(db, service, "one@example.com", admin: true);
        await SignedUpAsync(db, service, "two@example.com", admin: true);

        var result = await service.DeleteAccountAsync(first.UserId, "hunter22");

        Assert.Equal(DeleteAccountOutcome.Deleted, result.Outcome);
        Assert.Single(db.Users);
    }

    [Fact]
    public async Task DeleteAccountAsync_never_blocks_a_non_admin_on_the_admin_count()
    {
        using var db = TestDbContextFactory.Create();
        var (service, _) = MakeService(db);
        var plain = await SignedUpAsync(db, service, "plain@example.com");

        // No admin exists at all, and the caller is not one.
        Assert.Equal(DeleteAccountOutcome.Deleted, (await service.DeleteAccountAsync(plain.UserId, "hunter22")).Outcome);
    }

    [Fact]
    public async Task DeleteAccountAsync_wrong_guesses_share_the_throttle_with_change_password()
    {
        using var db = TestDbContextFactory.Create();
        var throttle = new Hosting.LoginThrottle(
            Microsoft.Extensions.Options.Options.Create(new Hosting.LoginThrottleOptions()), TimeProvider.System);
        var (service, _) = MakeService(db, throttle);
        var user = await SignedUpAsync(db, service);
        var max = new Hosting.LoginThrottleOptions().MaxFailures;

        for (var i = 0; i < max; i++) await service.DeleteAccountAsync(user.UserId, "nope");

        var blocked = await service.DeleteAccountAsync(user.UserId, "hunter22");
        Assert.Equal(DeleteAccountOutcome.Throttled, blocked.Outcome);
        Assert.Single(db.Users);
        Assert.Equal(ChangePasswordOutcome.Throttled, (await service.ChangePasswordAsync(user.UserId, "hunter22", "better-pass1")).Outcome);
    }
}
