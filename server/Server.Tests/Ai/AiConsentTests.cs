using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S2: the consent to let the AI look at plant photos. Stored on the caller's own account, tied to the
// notice version AND a consent id derived from where the model runs, so a changed provider asks again.
public class AiConsentTests
{
    private const string Local = "http://localhost:11435";
    private const string Outside = "https://gpu.example.com";

    private static AiOptions Opts(string baseUrl = Local, bool enabled = true, string[]? privateHosts = null, string? notice = null) =>
        new() { Enabled = enabled, BaseUrl = baseUrl, PrivateHosts = privateHosts ?? [], ConsentNoticeId = notice };

    private static AiConsentService Service(AppDbContext db, AiOptions o, TimeProvider? time = null) =>
        new(db, Options.Create(o), time ?? new TestClock());

    private static async Task<AppDbContext> DbWithUsersAsync(params string[] ids)
    {
        var db = TestDbContextFactory.Create();
        foreach (var id in ids) db.Users.Add(new User { UserId = id, Email = id + "@example.com", Password = "x" });
        await db.SaveChangesAsync();
        return db;
    }

    private static Task<User> UserAsync(AppDbContext db, string id) => db.Users.AsNoTracking().SingleAsync(u => u.UserId == id);

    // ---- grant and withdraw ----

    [Fact]
    public async Task Agreeing_stores_the_time_version_and_consent_id_on_the_callers_account_only()
    {
        await using var db = await DbWithUsersAsync("u1", "u2");
        var o = Opts();

        var outcome = await Service(db, o).SetAsync("u1", true, AiHost.LocalConsentVersion, default);

        Assert.Equal(AiConsentOutcome.Done, outcome);
        var u1 = await UserAsync(db, "u1");
        Assert.NotNull(u1.AiConsentAt);
        Assert.Equal((short)AiHost.LocalConsentVersion, u1.AiConsentVersion);
        Assert.Equal(AiHost.RequiredConsentId(o), u1.AiConsentNotice);
        var u2 = await UserAsync(db, "u2");
        Assert.Equal((null, null, null), (u2.AiConsentAt, u2.AiConsentVersion, u2.AiConsentNotice));
        Assert.True(await Service(db, o).HasValidConsentAsync("u1", default));
        Assert.False(await Service(db, o).HasValidConsentAsync("u2", default));
    }

    [Fact]
    public async Task With_AI_off_a_stored_consent_does_not_count()
    {
        await using var db = await DbWithUsersAsync("u1");
        await Service(db, Opts()).SetAsync("u1", true, 1, default);

        Assert.True(await Service(db, Opts()).HasValidConsentAsync("u1", default));
        Assert.False(await Service(db, Opts(enabled: false)).HasValidConsentAsync("u1", default));
    }

    [Theory]
    [InlineData("{}", false)]
    [InlineData("{\"agree\":true,\"version\":1}", false)]
    [InlineData("{\"version\":1}", false)]
    [InlineData("{\"agreed\":null,\"version\":1}", false)]
    [InlineData("{\"agreed\":true,\"version\":1}", true)]
    [InlineData("{\"agreed\":false}", true)]
    public void A_missing_or_misspelled_agreed_field_is_a_validation_error_never_a_silent_withdraw(string json, bool valid)
    {
        var request = System.Text.Json.JsonSerializer.Deserialize<AiConsentRequest>(json, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;

        var ok = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            request, new System.ComponentModel.DataAnnotations.ValidationContext(request), new List<System.ComponentModel.DataAnnotations.ValidationResult>(), validateAllProperties: true);

        Assert.Equal(valid, ok);
    }

    [Fact]
    public async Task Withdrawing_clears_all_three_fields_and_works_for_any_version_and_even_with_AI_off()
    {
        await using var db = await DbWithUsersAsync("u1");
        await Service(db, Opts()).SetAsync("u1", true, AiHost.LocalConsentVersion, default);

        var outcome = await Service(db, Opts(enabled: false)).SetAsync("u1", false, 999, default);

        Assert.Equal(AiConsentOutcome.Done, outcome);
        var u1 = await UserAsync(db, "u1");
        Assert.Equal((null, null, null), (u1.AiConsentAt, u1.AiConsentVersion, u1.AiConsentNotice));
        Assert.False(await Service(db, Opts()).HasValidConsentAsync("u1", default));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(2)]
    [InlineData(-1)]
    [InlineData(32768)]
    public async Task Agreeing_to_a_version_other_than_the_required_one_stores_nothing(int version)
    {
        await using var db = await DbWithUsersAsync("u1");

        var outcome = await Service(db, Opts()).SetAsync("u1", true, version, default);

        Assert.Equal(AiConsentOutcome.VersionMismatch, outcome);
        Assert.Null((await UserAsync(db, "u1")).AiConsentAt);
    }

    [Fact]
    public async Task Agreeing_while_AI_is_off_stores_nothing()
    {
        await using var db = await DbWithUsersAsync("u1");

        Assert.Equal(AiConsentOutcome.Disabled, await Service(db, Opts(enabled: false)).SetAsync("u1", true, AiHost.LocalConsentVersion, default));
        Assert.Null((await UserAsync(db, "u1")).AiConsentAt);
    }

    [Fact]
    public async Task An_unknown_account_is_not_found_and_a_mismatching_version_is_not_stored_for_an_outside_host()
    {
        await using var db = await DbWithUsersAsync("u1");

        Assert.Equal(AiConsentOutcome.NotFound, await Service(db, Opts()).SetAsync("ghost", true, 1, default));
        Assert.Equal(AiConsentOutcome.NotFound, await Service(db, Opts()).SetAsync("ghost", false, 1, default));
        Assert.False(await Service(db, Opts()).HasValidConsentAsync("ghost", default));
        // Outside host needs version 2: the local version 1 is refused.
        Assert.Equal(AiConsentOutcome.VersionMismatch, await Service(db, Opts(Outside)).SetAsync("u1", true, 1, default));
        Assert.Equal(AiConsentOutcome.Done, await Service(db, Opts(Outside)).SetAsync("u1", true, 2, default));
    }

    // ---- the consent id: a changed provider asks again (R-S1-6 carry-over) ----

    [Fact]
    public async Task A_consent_stops_counting_when_the_outside_provider_changes_even_at_the_same_version()
    {
        await using var db = await DbWithUsersAsync("u1");
        var first = Opts(Outside);
        await Service(db, first).SetAsync("u1", true, 2, default);
        Assert.True(await Service(db, first).HasValidConsentAsync("u1", default));

        var other = Opts("https://other-gpu.example.net");

        Assert.Equal(AiHost.RequiredConsentVersion(first), AiHost.RequiredConsentVersion(other));
        Assert.False(await Service(db, other).HasValidConsentAsync("u1", default));
        Assert.Equal((short)2, (await UserAsync(db, "u1")).AiConsentVersion);   // the old agreement is still on file, just not valid
    }

    [Fact]
    public async Task A_consent_stops_counting_when_the_private_hosts_list_is_edited_or_the_notice_id_changes_or_the_port_changes()
    {
        await using var db = await DbWithUsersAsync("u1");
        var baseline = Opts("http://gpu-box:11434", privateHosts: ["gpu-box"]);
        await Service(db, baseline).SetAsync("u1", true, 1, default);
        Assert.True(await Service(db, baseline).HasValidConsentAsync("u1", default));

        Assert.False(await Service(db, Opts("http://gpu-box:11434", privateHosts: ["gpu-box", "other-box"])).HasValidConsentAsync("u1", default));
        Assert.False(await Service(db, Opts("http://gpu-box:11434", privateHosts: ["gpu-box"], notice: "2027-01")).HasValidConsentAsync("u1", default));
        Assert.False(await Service(db, Opts("http://gpu-box:9999", privateHosts: ["gpu-box"])).HasValidConsentAsync("u1", default));
        // The same settings written differently (case, order) still match.
        Assert.True(await Service(db, Opts("http://GPU-BOX:11434", privateHosts: ["GPU-BOX"])).HasValidConsentAsync("u1", default));
    }

    [Fact]
    public async Task A_consent_made_for_the_local_notice_stops_counting_when_the_host_turns_outside()
    {
        await using var db = await DbWithUsersAsync("u1");
        await Service(db, Opts()).SetAsync("u1", true, 1, default);

        Assert.False(await Service(db, Opts(Outside)).HasValidConsentAsync("u1", default));
    }

    [Fact]
    public void The_consent_id_is_stable_hex_and_never_shows_the_host()
    {
        var id = AiHost.RequiredConsentId(Opts(Outside));

        Assert.Equal(id, AiHost.RequiredConsentId(Opts(Outside)));
        Assert.Matches("^[0-9a-f]{32}$", id);
        Assert.DoesNotContain("example", id);
        Assert.NotEqual(id, AiHost.RequiredConsentId(Opts(Local)));
    }

    [Theory]
    [InlineData("2027-01", true)]
    [InlineData("notice_v2.1:a-b", true)]
    [InlineData("has space", false)]
    [InlineData("semi;colon", false)]
    public void The_notice_id_option_is_plain_and_short(string notice, bool ok)
    {
        var result = new AiOptionsValidator(allowFake: false).Validate(null, Opts(notice: notice));

        Assert.Equal(ok, result.Succeeded);
        Assert.False(new AiOptionsValidator(false).Validate(null, Opts(notice: new string('a', 65))).Succeeded);
    }

    // ---- status ----

    [Fact]
    public async Task Status_reports_consent_only_when_the_stored_one_matches_the_required_one()
    {
        await using var db = await DbWithUsersAsync("u1");
        var o = Opts();
        var client = new Mock<IAiVisionClient>();
        client.Setup(c => c.IsReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(true);
        AiStatusService Status(AiOptions options) => new(Options.Create(options), client.Object, new TestClock(), Service(db, options), db);

        var none = await Status(o).GetStatusAsync("u1", default);
        Assert.Equal((false, (int?)null, 1), (none.Consent, none.ConsentVersion, none.RequiredVersion));

        await Service(db, o).SetAsync("u1", true, 1, default);
        var given = await Status(o).GetStatusAsync("u1", default);
        Assert.Equal((true, (int?)1), (given.Consent, given.ConsentVersion));

        var moved = await Status(Opts(Outside)).GetStatusAsync("u1", default);
        Assert.Equal((false, (int?)1, 2), (moved.Consent, moved.ConsentVersion, moved.RequiredVersion));
    }

    // ---- controller: the claim is the only account ----

    // The action takes its two services as parameters, so the tests pass them the same way.
    private sealed class Harness(UsersController c, Mock<IAiConsentService> consent, Mock<IAiStatusService> status)
    {
        public Mock<IAiConsentService> Consent { get; } = consent;

        public Task<IActionResult> SetConsent(AiConsentRequest request, CancellationToken ct) => c.SetAiConsent(request, consent.Object, status.Object, ct);
    }

    private static (Harness C, Mock<IAiConsentService> Consent) Controller(string? user = "u1")
    {
        var consent = new Mock<IAiConsentService>();
        var status = new Mock<IAiStatusService>();
        status.Setup(s => s.GetStatusAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(new AiStatusDto { Enabled = true, Consent = true });
        var controller = new UsersController(Mock.Of<SeedsBank.Server.Services.IAuthService>());
        if (user is not null) ControllerTestHelpers.SetUser(controller, user);
        else controller.ControllerContext = new ControllerContext { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() };
        return (new Harness(controller, consent, status), consent);
    }

    [Fact]
    public async Task The_consent_action_uses_the_claim_user_and_returns_the_new_status()
    {
        var (c, consent) = Controller("u1");
        consent.Setup(s => s.SetAsync("u1", true, 1, It.IsAny<CancellationToken>())).ReturnsAsync(AiConsentOutcome.Done);

        var ok = Assert.IsType<OkObjectResult>(await c.SetConsent(new AiConsentRequest { Agreed = true, Version = 1 }, default));

        Assert.True(Assert.IsType<AiStatusDto>(ok.Value).Consent);
        consent.Verify(s => s.SetAsync(It.Is<string>(u => u != "u1"), It.IsAny<bool>(), It.IsAny<int>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Without_a_user_claim_the_consent_action_is_401_and_touches_nothing()
    {
        var (c, consent) = Controller(null);

        Assert.IsType<UnauthorizedResult>(await c.SetConsent(new AiConsentRequest { Agreed = true, Version = 1 }, default));
        consent.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(AiConsentOutcome.VersionMismatch, 409, "consent_version")]
    [InlineData(AiConsentOutcome.Disabled, 503, "ai_unavailable")]
    public async Task The_consent_action_maps_refusals_to_stable_codes(AiConsentOutcome outcome, int status, string code)
    {
        var (c, consent) = Controller();
        consent.Setup(s => s.SetAsync("u1", true, 7, It.IsAny<CancellationToken>())).ReturnsAsync(outcome);

        var result = Assert.IsAssignableFrom<ObjectResult>(await c.SetConsent(new AiConsentRequest { Agreed = true, Version = 7 }, default));

        Assert.Equal(status, result.StatusCode);
        Assert.Equal(code, result.Value!.GetType().GetProperty("code")!.GetValue(result.Value));
        Assert.NotNull(result.Value.GetType().GetProperty("message")!.GetValue(result.Value));
    }

    [Fact]
    public async Task The_consent_action_is_404_for_a_gone_account()
    {
        var (c, consent) = Controller();
        consent.Setup(s => s.SetAsync("u1", false, 0, It.IsAny<CancellationToken>())).ReturnsAsync(AiConsentOutcome.NotFound);

        Assert.IsType<NotFoundResult>(await c.SetConsent(new AiConsentRequest { Agreed = false }, default));
    }

    [Fact]
    public void The_consent_route_is_a_put_under_api_users_authorized_and_rate_limited_and_has_no_user_id_anywhere()
    {
        var action = typeof(UsersController).GetMethod(nameof(UsersController.SetAiConsent))!;

        Assert.Equal("ai-consent", action.GetCustomAttribute<HttpPutAttribute>()!.Template);
        Assert.Equal("api/users", typeof(UsersController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.NotNull(action.GetCustomAttribute<AuthorizeAttribute>());
        Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Contains(action.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiRateLimitFilter));
        Assert.DoesNotContain(action.GetParameters(), p => p.Name!.Contains("user", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(new[] { "request", "consent", "status", "ct" }, action.GetParameters().Select(p => p.Name));
        Assert.DoesNotContain(typeof(AiConsentRequest).GetProperties(), p => p.Name.Contains("User", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(new[] { "Agreed", "Version" }, typeof(AiConsentRequest).GetProperties().Select(p => p.Name).OrderBy(n => n));
    }
}
