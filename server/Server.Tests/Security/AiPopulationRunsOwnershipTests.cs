using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Ai;
using SeedsBank.Server.Tests.Controllers;
using static SeedsBank.Server.Tests.Ai.AiProposeKit;

namespace SeedsBank.Server.Tests.Security;

// Step 9, S4 (R-S4-1, A3): every population AI route. 401 for nobody, 403 when the route user is not the caller,
// 404 for a project that is not the caller's and for a population, run or trait that is not in it, no bypass for an
// admin; every rejection writes nothing, calls no provider and reads no photo.
public class AiPopulationRunsOwnershipTests
{
    // A (u1/p1: a population of plants with photos, a draft waiting for approval) and B (u2/p2: the same).
    private sealed class World
    {
        public AiWorld W = null!;
        public string BUser = null!, BProject = null!;
        public int APop, BPop;
        public Guid ADraft, BDraft;
        public AiRunDto BDraftDto = null!;
    }

    private static async Task<World> NewAsync()
    {
        var w = await WorldAsync(3);
        var b = await w.OtherUserAsync();
        var second = await w.S.FounderAsync(b.Project, "B-2");
        await w.AddPhotoAsync(second, project: b.Project);
        var aDraft = await w.ProposeAndFinishAsync();
        var bDraft = (await w.Runs.StartProposalAsync(b.User, b.Project, b.Plant.PopulationId, false, default))!;
        await w.DrainAsync();
        var bRead = (await w.Runs.GetRunAsync(b.Project, bDraft.Id, default))!;
        Assert.Equal(AiRunStatuses.AwaitingApproval, bRead.Status);
        w.Client.Calls.Clear();
        w.S.Storage.OpenedKeys.Clear();
        return new World { W = w, BUser = b.User, BProject = b.Project, APop = w.Pop(), BPop = b.Plant.PopulationId, ADraft = aDraft.Id, BDraft = bDraft.Id, BDraftDto = bRead };
    }

    private static AiPopulationRunsController Controller(World x, string caller, bool admin = false)
    {
        var c = new AiPopulationRunsController(x.W.Runs, x.W.S.Projects);
        ControllerTestHelpers.SetUser(c, caller, admin);
        return c;
    }

    private static async Task<string> SnapshotAsync(World x) =>
        System.Text.Json.JsonSerializer.Serialize(new
        {
            Runs = await x.W.Db.AiRuns.AsNoTracking().OrderBy(r => r.Id).Select(r => new { r.Id, r.Status, r.CancelRequested, r.ProposalJson, r.QueuedAt, r.TraitIdsJson }).ToListAsync(),
            Items = await x.W.Db.AiRunItems.AsNoTracking().OrderBy(i => i.Id).Select(i => new { i.Id, i.Status, i.Attempts, i.Description }).ToListAsync(),
            Traits = await x.W.Db.TraitDefinitions.AsNoTracking().OrderBy(t => t.Id).Select(t => new { t.Id, t.Name, t.AiSuggest, t.AiLessReliable, t.AiHowToJudge, t.IsArchived }).ToListAsync(),
            Options = await x.W.Db.TraitOptions.AsNoTracking().OrderBy(o => o.Id).Select(o => new { o.Id, o.Label, o.AiNote }).ToListAsync(),
        });

    private static ApproveProposalRequest AnyApproval(World x) => ApproveAll(x.BDraftDto);

    // Every route as a call (userId, projectId, population, run) on a controller.
    private static readonly (string Name, Func<World, AiPopulationRunsController, string, string, int, Guid, Task<IActionResult>> Call)[] Routes =
    [
        ("propose", (x, c, u, p, pop, _) => c.StartProposal(u, p, pop, null, default)),
        ("latest", (x, c, u, p, pop, _) => c.GetLatestPopulationRun(u, p, pop, default)),
        ("scoring", (x, c, u, p, pop, _) => c.StartScoring(u, p, pop, new StartScoringRequest { TraitIds = [1] }, default)),
        ("approve", (x, c, u, p, _, run) => c.Approve(u, p, run, AnyApproval(x), default)),
    ];

    public static IEnumerable<object[]> RouteNames() => Routes.Select(r => new object[] { r.Name });

    private static Func<World, AiPopulationRunsController, string, string, int, Guid, Task<IActionResult>> Call(string name) => Routes.Single(r => r.Name == name).Call;

    [Theory, MemberData(nameof(RouteNames))]
    public async Task The_route_user_must_be_the_caller_403_for_another_breeder_and_for_an_admin(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);

        Assert.IsType<ForbidResult>(await Call(route)(x, Controller(x, x.BUser), AiWorld.User, AiWorld.Project, x.APop, x.ADraft));
        Assert.IsType<ForbidResult>(await Call(route)(x, Controller(x, "admin-1", admin: true), AiWorld.User, AiWorld.Project, x.APop, x.ADraft));
        Assert.IsType<ForbidResult>(await Call(route)(x, Controller(x, AiWorld.User), x.BUser, x.BProject, x.BPop, x.BDraft));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
        Assert.Empty(x.W.S.Storage.OpenedKeys);
    }

    [Theory, MemberData(nameof(RouteNames))]
    public async Task A_project_that_is_not_the_callers_is_404_even_with_the_callers_own_user_id_and_for_an_admin(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);

        Assert.IsType<NotFoundResult>(await Call(route)(x, Controller(x, x.BUser), x.BUser, AiWorld.Project, x.APop, x.ADraft));
        Assert.IsType<NotFoundResult>(await Call(route)(x, Controller(x, "admin-1", admin: true), "admin-1", AiWorld.Project, x.APop, x.ADraft));
        Assert.IsType<NotFoundResult>(await Call(route)(x, Controller(x, AiWorld.User), AiWorld.User, "no-such-project", x.APop, x.ADraft));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
        Assert.Empty(x.W.S.Storage.OpenedKeys);
    }

    [Theory]
    [InlineData("propose")]
    [InlineData("latest")]
    [InlineData("scoring")]
    public async Task A_population_of_another_project_or_a_missing_population_is_404_with_the_same_answer_and_writes_nothing(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);
        var a = Controller(x, AiWorld.User);

        var foreign = await Call(route)(x, a, AiWorld.User, AiWorld.Project, x.BPop, x.ADraft);
        var missing = await Call(route)(x, a, AiWorld.User, AiWorld.Project, 987654, x.ADraft);

        Assert.IsType<NotFoundResult>(foreign);
        Assert.IsType<NotFoundResult>(missing);
        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
    }

    [Fact]
    public async Task A_run_of_another_project_or_a_missing_run_is_404_and_the_foreign_draft_is_not_approved_or_leaked()
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);
        var a = Controller(x, AiWorld.User);

        var foreign = await a.Approve(AiWorld.User, AiWorld.Project, x.BDraft, AnyApproval(x), default);
        var missing = await a.Approve(AiWorld.User, AiWorld.Project, Guid.NewGuid(), AnyApproval(x), default);

        Assert.IsType<NotFoundResult>(foreign);
        Assert.IsType<NotFoundResult>(missing);
        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await x.W.RunAsync(x.BDraft)).Status);
        // The foreign draft is no part of A's reads either.
        var latest = Assert.IsType<OkObjectResult>(await a.GetLatestPopulationRun(AiWorld.User, AiWorld.Project, x.APop, default));
        Assert.Equal(x.ADraft, Assert.IsType<AiRunDto>(latest.Value).Id);
        Assert.Null(await x.W.Runs.GetRunAsync(AiWorld.Project, x.BDraft, default));
    }

    [Fact]
    public async Task A_trait_of_another_project_in_the_body_is_refused_and_nothing_is_written_in_either_project()
    {
        var x = await NewAsync();
        var foreign = await x.W.Db.TraitDefinitions.SingleAsync(t => t.ProjectId == x.BProject);
        var before = await SnapshotAsync(x);
        var a = Controller(x, AiWorld.User);

        // Scoring with B's trait: 400, the same answer as a trait that does not exist.
        var scoring = Assert.IsType<ObjectResult>(await a.StartScoring(AiWorld.User, AiWorld.Project, x.APop, new StartScoringRequest { TraitIds = [foreign.Id] }, default));
        var missing = Assert.IsType<ObjectResult>(await a.StartScoring(AiWorld.User, AiWorld.Project, x.APop, new StartScoringRequest { TraitIds = [987654] }, default));
        Assert.Equal((400, missing.StatusCode), (scoring.StatusCode, missing.StatusCode));
        Assert.Equal(Message(missing), Message(scoring));

        // Approving A's draft while reusing B's trait: 404 like a missing one.
        var draft = (await x.W.Runs.GetRunAsync(AiWorld.Project, x.ADraft, default))!;
        var reuse = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, x.ADraft, ApproveAll(draft, t => { if (t.Key == "t1") t.ExistingTraitId = foreign.Id; }), default));
        var reuseMissing = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, x.ADraft, ApproveAll(draft, t => { if (t.Key == "t1") t.ExistingTraitId = 987654; }), default));
        Assert.Equal((404, 404), (reuse.StatusCode, reuseMissing.StatusCode));
        Assert.Equal(Message(reuseMissing), Message(reuse));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
    }

    private static string? Message(ObjectResult r) => r.Value!.GetType().GetProperty("message")!.GetValue(r.Value) as string;

    [Fact]
    public async Task The_owner_gets_the_documented_answers()
    {
        var x = await NewAsync();
        var a = Controller(x, AiWorld.User);
        var draft = (await x.W.Runs.GetRunAsync(AiWorld.Project, x.ADraft, default))!;
        Assert.NotNull(draft.Proposal);

        var latest = Assert.IsType<OkObjectResult>(await a.GetLatestPopulationRun(AiWorld.User, AiWorld.Project, x.APop, default));
        Assert.Equal(AiRunStatuses.AwaitingApproval, Assert.IsType<AiRunDto>(latest.Value).Status);

        var approved = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        Assert.Equal(201, approved.StatusCode);
        var body = Assert.IsType<ApproveProposalResponse>(approved.Value);
        Assert.Equal(AiRunKinds.Score, body.ScoreRun.Kind);
        Assert.Equal(2, body.TraitIds.Count);

        await x.W.Runs.CancelAsync(AiWorld.Project, body.ScoreRun.Id, default);
        var proposed = Assert.IsType<ObjectResult>(await a.StartProposal(AiWorld.User, AiWorld.Project, x.APop, new StartProposalRequest(), default));
        Assert.Equal(202, proposed.StatusCode);
        Assert.Equal((AiRunKinds.Propose, AiRunStatuses.Queued), (Assert.IsType<AiRunDto>(proposed.Value).Kind, Assert.IsType<AiRunDto>(proposed.Value).Status));
        await x.W.Runs.CancelAsync(AiWorld.Project, ((AiRunDto)proposed.Value!).Id, default);

        var scoring = Assert.IsType<ObjectResult>(await a.StartScoring(AiWorld.User, AiWorld.Project, x.APop, new StartScoringRequest { TraitIds = [body.TraitIds[0]] }, default));
        Assert.Equal(202, scoring.StatusCode);
    }

    [Fact]
    public async Task A_population_that_never_had_a_run_gives_204()
    {
        var w = await WorldAsync(2);
        var c = new AiPopulationRunsController(w.Runs, w.S.Projects);
        ControllerTestHelpers.SetUser(c, AiWorld.User);

        Assert.IsType<NoContentResult>(await c.GetLatestPopulationRun(AiWorld.User, AiWorld.Project, w.Pop(), default));
    }

    [Fact]
    public async Task Rule_violations_use_the_shared_error_shape_with_their_status_and_retry_after()
    {
        var x = await NewAsync();
        var a = Controller(x, AiWorld.User);
        var draft = (await x.W.Runs.GetRunAsync(AiWorld.Project, x.ADraft, default))!;

        string Code(ObjectResult r) => (string)r.Value!.GetType().GetProperty("code")!.GetValue(r.Value)!;

        await x.W.Consent.SetAsync(AiWorld.User, false, 0, default);
        var consent = Assert.IsType<ObjectResult>(await a.StartProposal(AiWorld.User, AiWorld.Project, x.APop, null, default));
        Assert.Equal((403, PedigreeCodes.AiConsentRequired), (consent.StatusCode, Code(consent)));
        var consentApprove = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, x.ADraft, ApproveAll(draft), default));
        Assert.Equal((403, PedigreeCodes.AiConsentRequired), (consentApprove.StatusCode, Code(consentApprove)));
        await x.W.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);
        draft = await x.W.ProposeAndFinishAsync();   // withdrawing cancelled the first draft

        var first = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        Assert.Equal(201, first.StatusCode);
        var again = Assert.IsType<ObjectResult>(await a.Approve(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        Assert.Equal((409, PedigreeCodes.NotAwaitingApproval), (again.StatusCode, Code(again)));
        Assert.NotNull(again.Value!.GetType().GetProperty("message")!.GetValue(again.Value));

        var busy = Assert.IsType<ObjectResult>(await a.StartProposal(AiWorld.User, AiWorld.Project, x.APop, null, default));
        Assert.Equal((409, PedigreeCodes.RunActive), (busy.StatusCode, Code(busy)));

        x.W.Options.DailyProposeRunsPerUser = 1;
        await x.W.Runs.CancelAsync(AiWorld.Project, ((ApproveProposalResponse)first.Value!).ScoreRun.Id, default);
        var limit = Assert.IsType<ObjectResult>(await a.StartProposal(AiWorld.User, AiWorld.Project, x.APop, null, default));
        Assert.Equal((429, PedigreeCodes.DailyProposeLimit), (limit.StatusCode, Code(limit)));
        Assert.True(int.Parse(a.Response.Headers.RetryAfter.ToString()) > 0);

        x.W.Options.Enabled = false;
        var off = Assert.IsType<ObjectResult>(await a.StartScoring(AiWorld.User, AiWorld.Project, x.APop, new StartScoringRequest { TraitIds = [1] }, default));
        Assert.Equal(503, off.StatusCode);
    }

    // ---- 401 and rate limits ----

    [Fact]
    public void Every_route_needs_a_signed_in_user_and_none_is_admin_only_or_anonymous()
    {
        var type = typeof(AiPopulationRunsController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => string.IsNullOrEmpty(a.Policy) && string.IsNullOrEmpty(a.Roles));
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any()).ToList();
        Assert.Equal(4, actions.Count);
        foreach (var action in actions)
        {
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
            Assert.DoesNotContain(action.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
            Assert.Equal(["userId", "projectId"], action.GetParameters().Take(2).Select(p => p.Name));
        }
        Assert.Equal(["api/projects/{userId}/{projectId}"], type.GetCustomAttributes<RouteAttribute>().Select(r => r.Template));
        Assert.Equal(
            ["ai/runs/{runId:guid}/approve", "populations/{populationId:int}/ai/proposals", "populations/{populationId:int}/ai/runs/latest", "populations/{populationId:int}/ai/scoring"],
            actions.Select(a => a.GetCustomAttributes().OfType<HttpMethodAttribute>().Single().Template!).Order());
    }

    [Fact]
    public void Every_route_has_the_ai_rate_limit_writes_have_the_start_limit_and_bodies_are_size_capped()
    {
        var type = typeof(AiPopulationRunsController);
        Assert.Contains(type.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiRateLimitFilter));
        foreach (var name in new[] { nameof(AiPopulationRunsController.StartProposal), nameof(AiPopulationRunsController.StartScoring), nameof(AiPopulationRunsController.Approve) })
        {
            var method = type.GetMethod(name)!;
            Assert.Contains(method.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiStartRateLimitFilter));
            Assert.NotEmpty(method.GetCustomAttributes<RequestSizeLimitAttribute>());
        }
        Assert.DoesNotContain(type.GetMethod(nameof(AiPopulationRunsController.GetLatestPopulationRun))!.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiStartRateLimitFilter));
        var limit = type.GetMethod(nameof(AiPopulationRunsController.Approve))!.GetCustomAttribute<RequestSizeLimitAttribute>()!;
        Assert.Equal(65536L, Convert.ToInt64(limit.GetType().GetField("_bytes", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(limit)));
    }

    [Fact]
    public void The_request_bodies_are_bounded_by_data_annotations()
    {
        T Attr<T>(Type t, string prop) where T : Attribute => t.GetProperty(prop)!.GetCustomAttribute<T>()!;

        Assert.Equal(8, Attr<MaxLengthAttribute>(typeof(ApproveProposalRequest), nameof(ApproveProposalRequest.Traits)).Length);
        Assert.Equal(30, Attr<MaxLengthAttribute>(typeof(ApproveTraitRequest), nameof(ApproveTraitRequest.Options)).Length);
        Assert.Equal(300, Attr<System.ComponentModel.DataAnnotations.StringLengthAttribute>(typeof(ApproveTraitRequest), nameof(ApproveTraitRequest.HowToJudge)).MaximumLength);
        Assert.Equal(300, Attr<System.ComponentModel.DataAnnotations.StringLengthAttribute>(typeof(ApproveOptionRequest), nameof(ApproveOptionRequest.Note)).MaximumLength);
        Assert.Equal(12, Attr<MaxLengthAttribute>(typeof(StartScoringRequest), nameof(StartScoringRequest.TraitIds)).Length);
        Assert.NotNull(Attr<System.ComponentModel.DataAnnotations.RequiredAttribute>(typeof(ApproveProposalRequest), nameof(ApproveProposalRequest.Traits)));
    }
}
