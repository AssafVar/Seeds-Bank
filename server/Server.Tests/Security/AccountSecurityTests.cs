using System.ComponentModel.DataAnnotations;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Security;

// The real pipeline (JWT bearer, the user/stamp check, the AdminOnly policy, the account
// endpoints and their limits) on a local Kestrel instance with an in-memory database.
public sealed class AccountHost : IAsyncDisposable
{
    public const string Key = "unit-test-signing-key-needs-to-be-long-enough-for-hmacsha256";
    private readonly WebApplication _app;
    public HttpClient Client { get; }

    private AccountHost(WebApplication app, HttpClient client) { _app = app; Client = client; }

    public static async Task<AccountHost> StartAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = Key,
            ["Jwt:Issuer"] = "t",
            ["Jwt:Audience"] = "t",
            ["Jwt:ExpiresMinutes"] = "120",
            ["RateLimiting:LoginPermitLimit"] = "1000",
            ["ForwardedHeaders:Enabled"] = "false",
            ["AllowedHosts"] = "127.0.0.1",
        });
        var dbName = Guid.NewGuid().ToString();
        builder.Services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(dbName));
        builder.Services.AddAppAuthentication(builder.Configuration);
        builder.Services.AddScoped<IAuthService, AuthService>();
        builder.Services.AddScoped<IWorkerService, WorkerService>();
        builder.Services.AddSingleton<IJwtTokenService, JwtTokenService>();
        builder.Services.AddControllers().AddApplicationPart(typeof(UsersController).Assembly);
        builder.Services.AddSameOriginHosting(builder.Configuration);

        var app = builder.Build();
        app.UseSameOriginHostingPreAuth();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapSameOriginHosting();
        await app.StartAsync();

        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        return new AccountHost(app, new HttpClient { BaseAddress = new Uri(address) });
    }

    public async Task<T> WithDb<T>(Func<AppDbContext, Task<T>> action)
    {
        using var scope = _app.Services.CreateScope();
        return await action(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    public async Task<string> SignupAsync(string email = "casey@example.com", string password = "hunter22", string? userId = null)
    {
        var response = await Client.PostAsJsonAsync("/api/users/signup", new { userId, email, password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await WithDb(db => db.Users.Where(u => u.Email == email).Select(u => u.UserId).SingleAsync());
    }

    public async Task<LoginResponse> LoginAsync(string email = "casey@example.com", string password = "hunter22")
    {
        var response = await Client.PostAsJsonAsync("/api/users/login", new { email, password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<LoginResponse>())!;
    }

    public Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, string? token, object? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return Client.SendAsync(request);
    }

    public async ValueTask DisposeAsync()
    {
        Client.Dispose();
        await _app.DisposeAsync();
    }
}

public class AccountSecurityTests
{
    private static readonly object NewWorker = new { name = "W", hourlyRate = 1 };

    [Fact]
    public async Task Signup_ignores_a_client_chosen_userId()
    {
        await using var host = await AccountHost.StartAsync();

        var id = await host.SignupAsync(userId: "attacker-chosen");

        Assert.NotEqual("attacker-chosen", id);
        Assert.Matches("^[A-Za-z0-9_-]{22}$", id);
    }

    [Theory]
    [InlineData("1234567")]
    [InlineData("")]
    public async Task Signup_refuses_a_short_password(string password)
    {
        await using var host = await AccountHost.StartAsync();

        var response = await host.Client.PostAsJsonAsync("/api/users/signup", new { email = "a@example.com", password });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty(await host.WithDb(db => db.Users.ToListAsync()));
    }

    [Fact]
    public async Task Signup_refuses_a_password_over_72_bytes_and_accepts_exactly_72()
    {
        await using var host = await AccountHost.StartAsync();

        var tooLong = await host.Client.PostAsJsonAsync("/api/users/signup", new { email = "a@example.com", password = new string('a', 73) });
        var exact = await host.Client.PostAsJsonAsync("/api/users/signup", new { email = "b@example.com", password = new string('a', 72) });

        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
        Assert.Equal(HttpStatusCode.OK, exact.StatusCode);
    }

    [Fact]
    public async Task Login_still_works_for_a_password_shorter_than_the_new_signup_rule()
    {
        await using var host = await AccountHost.StartAsync();
        await host.WithDb(async db =>
        {
            db.Users.Add(new User { UserId = "old", Email = "old@example.com", Password = BCrypt.Net.BCrypt.HashPassword("abc123", workFactor: 4) });
            await db.SaveChangesAsync();
            return 0;
        });

        var response = await host.Client.PostAsJsonAsync("/api/users/login", new { email = "old@example.com", password = "abc123" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_valid_token_works_and_the_account_endpoints_refuse_anonymous_calls()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();

        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", session.Token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await host.SendAsync(HttpMethod.Post, "/api/users/password", null, new { currentPassword = "hunter22", newPassword = "better-pass1" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await host.SendAsync(HttpMethod.Delete, "/api/users/me", null, new { password = "hunter22" })).StatusCode);
    }

    [Fact]
    public async Task Changing_the_password_invalidates_old_tokens_and_returns_a_working_new_one()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var first = await host.LoginAsync();
        var other = await host.LoginAsync(); // a second session

        var response = await host.SendAsync(HttpMethod.Post, "/api/users/password", first.Token,
            new { currentPassword = "hunter22", newPassword = "better-pass1" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var fresh = (await response.Content.ReadFromJsonAsync<LoginResponse>())!;
        Assert.Equal(first.UserId, fresh.UserId);
        Assert.Equal("casey@example.com", fresh.Email);
        Assert.False(string.IsNullOrEmpty(fresh.Token));
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", fresh.Token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", first.Token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", other.Token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await host.Client.PostAsJsonAsync("/api/users/login", new { email = "casey@example.com", password = "hunter22" })).StatusCode);
        await host.LoginAsync(password: "better-pass1");
    }

    [Fact]
    public async Task A_wrong_current_password_is_a_400_not_a_401_and_keeps_the_session()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();

        var response = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token,
            new { currentPassword = "not-it", newPassword = "better-pass1" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("current password is incorrect", await response.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", session.Token)).StatusCode);
        await host.LoginAsync(); // the old password still works
    }

    [Theory]
    [InlineData("short7!")]
    public async Task Change_password_validates_the_new_password(string newPassword)
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();

        var tooShort = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { currentPassword = "hunter22", newPassword });
        var tooLong = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { currentPassword = "hunter22", newPassword = new string('x', 73) });
        var missing = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { newPassword = "better-pass1" });
        var same = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { currentPassword = "hunter22", newPassword = "hunter22" });

        Assert.Equal(HttpStatusCode.BadRequest, tooShort.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, same.StatusCode);
        await host.LoginAsync(); // nothing changed
    }

    [Fact]
    public async Task Repeated_wrong_current_passwords_end_in_429_even_with_the_right_one()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();
        var max = new LoginThrottleOptions().MaxFailures;

        for (var i = 0; i < max; i++)
        {
            var wrong = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { currentPassword = "nope", newPassword = "better-pass1" });
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }
        var blocked = await host.SendAsync(HttpMethod.Post, "/api/users/password", session.Token, new { currentPassword = "hunter22", newPassword = "better-pass1" });

        Assert.Equal((HttpStatusCode)429, blocked.StatusCode);
        Assert.True(blocked.Headers.RetryAfter is not null);
        // The password did not change, and login for that email shares the backoff.
        Assert.Equal((HttpStatusCode)429,
            (await host.Client.PostAsJsonAsync("/api/users/login", new { email = "casey@example.com", password = "hunter22" })).StatusCode);
    }

    [Fact]
    public async Task Deleting_the_account_needs_the_password()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();

        var wrong = await host.SendAsync(HttpMethod.Delete, "/api/users/me", session.Token, new { password = "wrong" });
        var none = await host.SendAsync(HttpMethod.Delete, "/api/users/me", session.Token, new { });

        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Single(await host.WithDb(db => db.Users.ToListAsync()));
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", session.Token)).StatusCode);
    }

    [Fact]
    public async Task A_deleted_users_token_is_refused_everywhere_and_creates_nothing()
    {
        await using var host = await AccountHost.StartAsync();
        var userId = await host.SignupAsync();
        var session = await host.LoginAsync();

        var deleted = await host.SendAsync(HttpMethod.Delete, "/api/users/me", session.Token, new { password = "hunter22" });

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Empty(await host.WithDb(db => db.Users.ToListAsync()));
        foreach (var (method, url, body) in new (HttpMethod, string, object?)[]
        {
            (HttpMethod.Get, "/api/workers", null),
            (HttpMethod.Put, "/api/users/profile", new { userName = "x" }),
            (HttpMethod.Post, $"/api/projects/{userId}", new { projectId = "ghost", projectName = "G", plantType = "Tomato" }),
            (HttpMethod.Get, $"/api/projects/{userId}", null),
            (HttpMethod.Post, "/api/users/password", new { currentPassword = "hunter22", newPassword = "better-pass1" }),
            (HttpMethod.Delete, "/api/users/me", new { password = "hunter22" }),
        })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(method, url, session.Token, body)).StatusCode);
        }
        Assert.Empty(await host.WithDb(db => db.Projects.ToListAsync()));
    }

    [Fact]
    public async Task Signing_up_again_with_the_same_email_does_not_revive_the_old_token()
    {
        await using var host = await AccountHost.StartAsync();
        var oldId = await host.SignupAsync();
        var oldSession = await host.LoginAsync();
        await host.SendAsync(HttpMethod.Delete, "/api/users/me", oldSession.Token, new { password = "hunter22" });

        var newId = await host.SignupAsync();

        Assert.NotEqual(oldId, newId);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", oldSession.Token)).StatusCode);
    }

    [Fact]
    public async Task Deleting_an_account_that_owns_a_project_is_a_409_and_the_token_keeps_working()
    {
        await using var host = await AccountHost.StartAsync();
        var userId = await host.SignupAsync();
        var session = await host.LoginAsync();
        await host.WithDb(async db =>
        {
            db.Projects.Add(new Project { ProjectId = "p1", UserId = userId, ProjectName = "P", PlantType = "Tomato" });
            await db.SaveChangesAsync();
            return 0;
        });

        var response = await host.SendAsync(HttpMethod.Delete, "/api/users/me", session.Token, new { password = "hunter22" });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("owns-projects", json.RootElement.GetProperty("code").GetString());
        Assert.Equal(1, json.RootElement.GetProperty("projectCount").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", session.Token)).StatusCode);
    }

    [Fact]
    public async Task Admin_rights_come_from_the_database_not_the_token()
    {
        await using var host = await AccountHost.StartAsync();
        var userId = await host.SignupAsync();
        var session = await host.LoginAsync(); // the token says isAdmin = false

        // Promoted after the token was issued: allowed at once.
        await host.WithDb(async db => { (await db.Users.SingleAsync()).IsAdmin = true; await db.SaveChangesAsync(); return 0; });
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Post, "/api/workers", session.Token, NewWorker)).StatusCode);

        // Demoted: the same token (still saying admin if it was) is refused at once.
        await host.WithDb(async db => { (await db.Users.SingleAsync()).IsAdmin = false; await db.SaveChangesAsync(); return 0; });
        Assert.Equal(HttpStatusCode.Forbidden, (await host.SendAsync(HttpMethod.Post, "/api/workers", session.Token, NewWorker)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", session.Token)).StatusCode);
        Assert.Equal(userId, session.UserId);
    }

    [Fact]
    public async Task A_token_that_says_admin_does_not_make_a_non_admin_one()
    {
        await using var host = await AccountHost.StartAsync();
        var userId = await host.SignupAsync();
        var forged = Mint(userId, stamp: await host.WithDb(db => db.Users.Select(u => u.SecurityStamp).SingleAsync()), isAdmin: "true");

        Assert.Equal(HttpStatusCode.Forbidden, (await host.SendAsync(HttpMethod.Post, "/api/workers", forged, NewWorker)).StatusCode);
    }

    [Fact]
    public async Task A_token_without_a_stamp_or_with_the_wrong_one_is_refused()
    {
        await using var host = await AccountHost.StartAsync();
        var userId = await host.SignupAsync();
        var stamp = await host.WithDb(db => db.Users.Select(u => u.SecurityStamp).SingleAsync());

        Assert.Equal(HttpStatusCode.OK, (await host.SendAsync(HttpMethod.Get, "/api/workers", Mint(userId, stamp))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", Mint(userId, null))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", Mint(userId, "0000"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.SendAsync(HttpMethod.Get, "/api/workers", Mint("someone-else", stamp))).StatusCode);
    }

    [Fact]
    public async Task Profile_name_is_trimmed_and_limited()
    {
        await using var host = await AccountHost.StartAsync();
        await host.SignupAsync();
        var session = await host.LoginAsync();

        var tooLong = await host.SendAsync(HttpMethod.Put, "/api/users/profile", session.Token, new { userName = new string('n', 81) });
        var control = await host.SendAsync(HttpMethod.Put, "/api/users/profile", session.Token, new { userName = "bad\nname" });
        var ok = await host.SendAsync(HttpMethod.Put, "/api/users/profile", session.Token, new { userName = "  Sam  " });

        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, control.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("Sam", (await host.WithDb(db => db.Users.SingleAsync())).UserName);
        Assert.Contains("\"Sam\"", await ok.Content.ReadAsStringAsync());
        var exactly80 = await host.SendAsync(HttpMethod.Put, "/api/users/profile", session.Token, new { userName = new string('n', 80) });
        Assert.Equal(HttpStatusCode.OK, exactly80.StatusCode);
    }

    private static string Mint(string userId, string? stamp, string isAdmin = "false")
    {
        var claims = new List<Claim> { new("userId", userId), new("isAdmin", isAdmin) };
        if (stamp is not null) claims.Add(new Claim(UserTokenValidator.StampClaim, stamp));
        var token = new JwtSecurityToken("t", "t", claims, expires: DateTime.UtcNow.AddMinutes(5),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(AccountHost.Key)), SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}

// The attributes that make bad input a 400.
public class AccountDtoValidationTests
{
    private static bool Valid(object model) => Validator.TryValidateObject(model, new ValidationContext(model), new List<ValidationResult>(), true);

    [Theory]
    [InlineData(7, false)]
    [InlineData(8, true)]
    [InlineData(72, true)]
    [InlineData(73, false)]
    public void New_password_length_is_8_to_72_bytes(int length, bool expected)
    {
        Assert.Equal(expected, Valid(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = new string('a', length) }));
        Assert.Equal(expected, Valid(new SignupRequest { Email = "a@example.com", Password = new string('a', length) }));
    }

    [Fact]
    public void The_72_limit_counts_bytes_not_characters()
    {
        // 36 two-byte characters = 72 bytes; 37 = 74 bytes.
        Assert.True(Valid(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = new string('é', 36) }));
        Assert.False(Valid(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = new string('é', 37) }));
    }

    [Fact]
    public void Current_password_and_delete_password_are_required_and_bounded()
    {
        Assert.False(Valid(new ChangePasswordRequest { NewPassword = "better-pass1" }));
        Assert.False(Valid(new ChangePasswordRequest { CurrentPassword = new string('a', 1025), NewPassword = "better-pass1" }));
        Assert.False(Valid(new DeleteAccountRequest()));
        Assert.True(Valid(new DeleteAccountRequest { Password = "x" }));
    }

    [Theory]
    [InlineData(80, true)]
    [InlineData(81, false)]
    public void User_name_is_at_most_80_characters(int length, bool expected)
    {
        Assert.Equal(expected, Valid(new UpdateProfileRequest { UserName = new string('n', length) }));
        Assert.Equal(expected, Valid(new SignupRequest { UserName = new string('n', length), Email = "a@example.com", Password = "hunter22" }));
    }

    [Theory]
    [InlineData("a\nb")]
    [InlineData("a\tb")]
    [InlineData("a\0b")]
    public void User_name_rejects_control_characters(string name)
    {
        Assert.False(Valid(new UpdateProfileRequest { UserName = name }));
    }

    [Fact]
    public void User_name_may_be_empty_and_is_normalized()
    {
        Assert.True(Valid(new UpdateProfileRequest { UserName = null }));
        Assert.Null(UserNameRules.Normalize("   "));
        Assert.Equal("Sam", UserNameRules.Normalize(" Sam "));
    }
}
