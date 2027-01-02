using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Email;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Tests.Ai;

// The "Email me when it is ready" email (R-C5-2).
public class AiRunNotifierTests
{
    private sealed class FakeOutbox : IEmailOutbox
    {
        public List<EmailMessage> Queued { get; } = new();
        public void Enqueue(EmailMessage message) => Queued.Add(message);
    }

    private static AiRunNotifier Notifier(AiWorld w, FakeOutbox outbox, string appUrl = "https://seeds.example", string host = "smtp.example", ILoggerFactory? logs = null) =>
        new(w.Db, w.Consent, outbox, Options.Create(new EmailOptions { Host = host, AppUrl = appUrl }), w.Clock,
            (logs ?? w.Logs).CreateLogger<AiRunNotifier>());

    private static async Task<AiRun> AddRunAsync(AiWorld w, string status, bool notify = true, string kind = AiRunKinds.Score, int done = 3, TimeSpan? ago = null)
    {
        var at = w.Clock.GetUtcNow().UtcDateTime - (ago ?? TimeSpan.FromMinutes(1));
        var run = new AiRun
        {
            Id = Guid.NewGuid(), ProjectId = AiWorld.Project, PopulationId = w.Plant.PopulationId, UserId = AiWorld.User, Kind = kind, Status = status,
            NotifyEmail = notify, TotalItems = 3, DoneItems = done, FailedItems = 3 - done, QueuedAt = at, FinishedAt = at,
        };
        w.Db.AiRuns.Add(run);
        await w.Db.SaveChangesAsync();
        return run;
    }

    [Theory]
    [InlineData(AiRunKinds.Score, AiRunStatuses.Done, 3, "Your AI results are ready")]
    [InlineData(AiRunKinds.Score, AiRunStatuses.DoneWithErrors, 2, "Your AI results are ready")]
    [InlineData(AiRunKinds.Score, AiRunStatuses.DoneWithErrors, 0, "The AI could not finish")]
    [InlineData(AiRunKinds.Score, AiRunStatuses.Failed, 1, "The AI could not finish")]
    [InlineData(AiRunKinds.Propose, AiRunStatuses.Failed, 0, "The AI could not finish")]
    [InlineData(AiRunKinds.Propose, AiRunStatuses.AwaitingApproval, 3, "The AI is waiting for your approval")]
    public async Task A_ticked_run_that_ended_sends_one_email_to_the_accounts_own_address(string kind, string status, int done, string subject)
    {
        var w = await AiWorld.NewAsync();
        var run = await AddRunAsync(w, status, kind: kind, done: done);
        var outbox = new FakeOutbox();

        Assert.Equal(1, await Notifier(w, outbox).SendDueAsync(default));
        Assert.Equal(0, await Notifier(w, outbox).SendDueAsync(default));

        var mail = Assert.Single(outbox.Queued);
        Assert.Equal("u1@example.com", mail.To);
        Assert.Equal(subject, mail.Subject);
        Assert.NotNull((await w.RunAsync(run.Id)).NotifiedAt);
    }

    [Theory]
    [InlineData(AiRunStatuses.Queued)]
    [InlineData(AiRunStatuses.Running)]
    [InlineData(AiRunStatuses.PausedCap)]
    [InlineData(AiRunStatuses.Cancelled)]
    [InlineData(AiRunStatuses.Approved)]
    public async Task A_run_that_is_going_stopped_or_answered_sends_nothing(string status)
    {
        var w = await AiWorld.NewAsync();
        await AddRunAsync(w, status);
        var outbox = new FakeOutbox();

        Assert.Equal(0, await Notifier(w, outbox).SendDueAsync(default));
        Assert.Empty(outbox.Queued);
    }

    [Fact]
    public async Task Nothing_is_sent_when_it_was_not_ticked_or_the_result_is_old()
    {
        var w = await AiWorld.NewAsync();
        await AddRunAsync(w, AiRunStatuses.Done, notify: false);
        await AddRunAsync(w, AiRunStatuses.Done, ago: TimeSpan.FromHours(25));
        var outbox = new FakeOutbox();

        Assert.Equal(0, await Notifier(w, outbox).SendDueAsync(default));
    }

    [Fact]
    public async Task Nothing_is_sent_after_consent_is_withdrawn_also_not_when_it_is_given_again()
    {
        var w = await AiWorld.NewAsync();
        await AddRunAsync(w, AiRunStatuses.Done);
        await w.Consent.SetAsync(AiWorld.User, false, AiHost.LocalConsentVersion, default);
        var outbox = new FakeOutbox();

        Assert.Equal(0, await Notifier(w, outbox).SendDueAsync(default));
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);
        Assert.Equal(0, await Notifier(w, outbox).SendDueAsync(default));
        Assert.Empty(outbox.Queued);
    }

    [Theory]
    [InlineData("", "smtp.example")]
    [InlineData("https://seeds.example", "")]
    public async Task Without_an_app_address_or_a_mail_server_the_run_is_left_unclaimed(string appUrl, string host)
    {
        var w = await AiWorld.NewAsync();
        var run = await AddRunAsync(w, AiRunStatuses.Done);
        var outbox = new FakeOutbox();

        Assert.Equal(0, await Notifier(w, outbox, appUrl, host).SendDueAsync(default));
        Assert.Null((await w.RunAsync(run.Id)).NotifiedAt);
    }

    [Fact]
    public async Task The_email_and_the_log_hold_nothing_a_person_typed()
    {
        var w = await AiWorld.NewAsync();
        var line = w.Db.Lines.First();
        line.Name = "LINE-SECRET";
        var project = w.Db.Projects.First();
        project.ProjectName = "PROJECT-SECRET";
        await AddRunAsync(w, AiRunStatuses.Done);
        var logs = new CapturingLoggerProvider();
        using var factory = LoggerFactory.Create(b => b.AddProvider(logs));
        var outbox = new FakeOutbox();

        await Notifier(w, outbox, logs: factory).SendDueAsync(default);

        var mail = Assert.Single(outbox.Queued);
        foreach (var body in new[] { mail.Subject, mail.Html, mail.Text, string.Join("\n", logs.Lines) })
        {
            foreach (var secret in new[] { "SECRET", "Colour", AiWorld.Project + "/", "u1@example.com" }) Assert.DoesNotContain(secret, body);
        }
        Assert.NotEmpty(logs.Lines);
        Assert.Contains("https://seeds.example/app\n", mail.Text);
        Assert.Contains("href=\"https://seeds.example/app\"", mail.Html);
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("https://seeds.example", true)]
    [InlineData("https://seeds.example/", true)]
    [InlineData("http://localhost:3000", true)]
    [InlineData("http://seeds.example", false)]
    [InlineData("https://user:pw@seeds.example", false)]
    [InlineData("https://seeds.example/path", false)]
    [InlineData("https://seeds.example?x=1", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("seeds.example", false)]
    public void The_app_address_is_only_an_origin_over_https(string url, bool valid) => Assert.Equal(valid, EmailOptions.IsValidAppUrl(url));
}
