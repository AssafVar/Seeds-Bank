using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.Email;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Ai;

// The "Email me when it is ready" email (step 9, C5; threat model R-C5-2). Called by the worker before every step.
//
// A run sends at most one email: it is claimed (notified_at) before the email is queued, so two workers or a restart
// never send it twice. The email queue is in memory, so a restart right after the claim can lose one; the Home page
// shows the same result. The address is the account's own, read here. The text is fixed: no photo, trait, reason or
// anything a person typed, and the link comes from configuration.
public sealed class AiRunNotifier
{
    // Older results are left alone: nobody wants last month's email when sending is switched on.
    public static readonly TimeSpan MaxAge = TimeSpan.FromHours(24);

    private static readonly string[] Kinds = [AiRunKinds.Propose, AiRunKinds.Score];
    private static readonly string[] Ended =
        [AiRunStatuses.AwaitingApproval, AiRunStatuses.Done, AiRunStatuses.DoneWithErrors, AiRunStatuses.Failed];

    private readonly AppDbContext _db;
    private readonly IAiConsentService _consent;
    private readonly IEmailOutbox _outbox;
    private readonly EmailOptions _email;
    private readonly TimeProvider _time;
    private readonly ILogger<AiRunNotifier> _logger;

    public AiRunNotifier(AppDbContext db, IAiConsentService consent, IEmailOutbox outbox, IOptions<EmailOptions> email,
        TimeProvider time, ILogger<AiRunNotifier> logger)
    {
        _db = db;
        _consent = consent;
        _outbox = outbox;
        _email = email.Value;
        _time = time;
        _logger = logger;
    }

    // Returns how many emails were queued.
    public async Task<int> SendDueAsync(CancellationToken ct)
    {
        if (_email.Host.Length == 0 || _email.AppUrl.Length == 0) return 0;

        var now = _time.GetUtcNow().UtcDateTime;
        var cutoff = now - MaxAge;
        var due = await (
            from r in _db.AiRuns.AsNoTracking()
            join p in _db.Projects on r.ProjectId equals p.ProjectId
            join u in _db.Users on r.UserId equals u.UserId
            where r.NotifyEmail && r.NotifiedAt == null && r.FinishedAt != null && r.FinishedAt >= cutoff
                && Kinds.Contains(r.Kind) && Ended.Contains(r.Status) && p.UserId == r.UserId
            orderby r.FinishedAt
            select new { r.Id, r.UserId, r.Status, Scored = r.DoneItems + r.SkippedItems, u.Email }).Take(20).ToListAsync(ct);

        var queued = 0;
        foreach (var run in due)
        {
            var allowed = await _consent.HasValidConsentAsync(run.UserId, ct);
            if (!await ClaimAsync(run.Id, run.Status, now, ct) || !allowed) continue;
            _outbox.Enqueue(AiRunEmail.For(run.Status, run.Scored, run.Email, _email.AppUrl));
            queued++;
            _logger.LogInformation("AI run {RunId}: email queued ({Status})", run.Id, run.Status);
        }
        return queued;
    }

    // True for the one caller that gets to send this run's email. The status must still be the one the email is about.
    private async Task<bool> ClaimAsync(Guid runId, string status, DateTime now, CancellationToken ct)
    {
        if (_db.Database.IsRelational())
        {
            return await _db.AiRuns.Where(r => r.Id == runId && r.NotifiedAt == null && r.Status == status)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.NotifiedAt, now), ct) == 1;
        }
        var run = await _db.AiRuns.FirstOrDefaultAsync(r => r.Id == runId && r.NotifiedAt == null && r.Status == status, ct);
        if (run is null) return false;
        run.NotifiedAt = now;
        await _db.SaveChangesAsync(ct);
        return true;
    }
}

// The three emails. Fixed words and one link, the same in every email.
public static class AiRunEmail
{
    private const string Why = "You got this because you ticked \"Email me when it is ready\".";

    public static EmailMessage For(string status, int scoredPlants, string to, string appUrl)
    {
        // A run in which not one plant could be checked has no groups to show.
        var ready = status == AiRunStatuses.Done || (status == AiRunStatuses.DoneWithErrors && scoredPlants > 0);
        var (subject, first, second) = status == AiRunStatuses.AwaitingApproval
            ? ("The AI is waiting for your approval",
                "The AI has found traits in your plants.",
                "It will not score the plants until you approve the traits. Open Seeds-Bank to check them.")
            : ready
                ? ("Your AI results are ready",
                    "The AI has finished checking your plants.",
                    "Open Seeds-Bank to see the groups.")
                : ("The AI could not finish",
                    "The AI stopped before it finished checking your plants.",
                    "Open Seeds-Bank to see what happened and try again.");

        var link = appUrl.TrimEnd('/') + "/app";
        var href = WebUtility.HtmlEncode(link);
        var text = $"{first}\n\n{second}\n\n{link}\n\n{Why}\n";
        var html = $"""
            <!DOCTYPE html>
            <html lang="en"><body style="margin:0;padding:24px;background:#F4F7F6;color:#14201C;font-family:Arial,sans-serif;font-size:16px;line-height:1.5">
            <div style="max-width:560px;margin:0 auto;padding:24px;background:#FFFFFF;border:1px solid #DDE5E2;border-radius:12px">
            <p style="margin:0 0 16px">{first}</p>
            <p style="margin:0 0 20px">{second}</p>
            <p style="margin:0 0 20px"><a href="{href}" style="display:inline-block;padding:12px 20px;background:#0F766E;color:#FFFFFF;border-radius:8px;font-weight:bold;text-decoration:none">Open Seeds-Bank</a></p>
            <p style="margin:0 0 16px;font-size:14px;color:#586862">If the button does not work, copy this address into your browser:<br><a href="{href}" style="color:#0F766E">{href}</a></p>
            <p style="margin:0;padding-top:12px;border-top:1px solid #DDE5E2;font-size:14px;color:#586862">{WebUtility.HtmlEncode(Why)}</p>
            </div></body></html>
            """;
        return new EmailMessage(to, subject, html, text);
    }
}
