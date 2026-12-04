using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B uses A's lots, fields, lines, sowings and plants with B's own
// projects. A's rows must not change or show up, and every answer is the one
// for an id that does not exist. (Wrong userId, foreign project, admin and
// signed-out on every route: RouteSweepTests.)
public class SowingsOwnershipTests
{
    private sealed record World(TwoUsers T, long LotA, SowingDto SowingA, long LotB);

    private static async Task<World> NewAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var s = t.S;
        var popA = t.AF1.Plants[0].PopulationId;
        await s.KeepAsync(TwoUsers.ProjectA, popA, t.AF1.Plants.ToArray());
        var pollA = (await s.SelfAsync(TwoUsers.ProjectA, popA, t.AF1.Plants.Take(1), on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lotA = (await s.Pollinations.AddLotAsync(TwoUsers.ProjectA, pollA.Id, new SeedLotRequest { SeedCount = 20, Storage = "A shelf" }))!.LotId!.Value;
        var sowingA = await s.Sowings.SowAsync(TwoUsers.ProjectA, TestServices.SowRequest((lotA, 4)));

        var bF1 = await s.CrossAsync(TwoUsers.ProjectB, t.B1, t.B2, "Roma B", count: 2);
        var popB = bF1.Plants[0].PopulationId;
        await s.KeepAsync(TwoUsers.ProjectB, popB, bF1.Plants.ToArray());
        var pollB = (await s.SelfAsync(TwoUsers.ProjectB, popB, bF1.Plants.Take(1), on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lotB = (await s.Pollinations.AddLotAsync(TwoUsers.ProjectB, pollB.Id, new SeedLotRequest { SeedCount = 8 }))!.LotId!.Value;
        return new World(t, lotA, sowingA, lotB);
    }

    private static async Task<string> SnapshotAsync(TwoUsers t, string project) =>
        JsonSerializer.Serialize(new
        {
            Sowings = await t.S.Db.Sowings.AsNoTracking().Where(x => x.ProjectId == project).OrderBy(x => x.Id).ToListAsync(),
            Items = await t.S.Db.SowingItems.AsNoTracking().Where(x => x.ProjectId == project).OrderBy(x => x.Id).ToListAsync(),
            Populations = await t.S.Db.SowingPopulations.AsNoTracking().Where(x => x.ProjectId == project).OrderBy(x => x.Id).ToListAsync(),
            Lots = await t.S.Db.SeedLots.AsNoTracking().Where(l => l.ProjectId == project).OrderBy(l => l.Id)
                .Select(l => new { l.Id, l.SeedCount, l.SownCount, l.RowVersion }).ToListAsync(),
            Plants = await t.S.Db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == project).OrderBy(i => i.PlantId)
                .Select(i => new { i.PlantId, i.Tag, i.PopulationId, i.SowingItemId, i.RowVersion }).ToListAsync(),
            Lines = await t.S.Db.Lines.AsNoTracking().Where(l => l.ProjectId == project).OrderBy(l => l.Id).Select(l => new { l.Id, l.NextSeq }).ToListAsync(),
        });

    private static async Task<PedigreeException> Thrown(Func<Task> action) => await Assert.ThrowsAsync<PedigreeException>(action);

    [Fact]
    public async Task B_cannot_read_preview_undo_or_list_As_sowings_through_B_projects()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var before = await SnapshotAsync(w.T, TwoUsers.ProjectA);

        foreach (var project in new[] { TwoUsers.ProjectB, TwoUsers.ProjectB2 })
        {
            Assert.Null(await s.Sowings.GetAsync(project, w.SowingA.Id));
            Assert.False(await s.Sowings.UndoAsync(project, w.SowingA.Id));
            Assert.Null(await s.SeedLots.GetSowingsAsync(project, w.LotA, new SowingHistoryQuery()));
        }

        Assert.Equal(before, await SnapshotAsync(w.T, TwoUsers.ProjectA));
        Assert.Equal(4, await s.Db.SowingItems.Where(i => i.ProjectId == TwoUsers.ProjectA).SumAsync(i => i.Quantity));
    }

    [Fact]
    public async Task As_lot_in_Bs_sowing_gives_the_same_400_as_an_unknown_lot_and_nothing_is_written()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var beforeA = await SnapshotAsync(w.T, TwoUsers.ProjectA);
        var beforeB = await SnapshotAsync(w.T, TwoUsers.ProjectB);

        SowingRequest Mixed(long foreignId) => TestServices.SowRequest((w.LotB, 2), (foreignId, 1));
        var foreign = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, Mixed(w.LotA)));
        var unknown = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, Mixed(987_654_321)));
        Assert.Equal((400, "lot_not_found", "items[1].lotId"), (foreign.StatusCode, foreign.Code, foreign.Field));
        Assert.Equal((unknown.StatusCode, unknown.Code, unknown.Field, unknown.Message), (foreign.StatusCode, foreign.Code, foreign.Field, foreign.Message));

        var previewForeign = await Thrown(() => s.Sowings.PreviewAsync(TwoUsers.ProjectB, Mixed(w.LotA)));
        Assert.Equal((foreign.Code, foreign.Field, foreign.Message), (previewForeign.Code, previewForeign.Field, previewForeign.Message));

        Assert.Equal(beforeA, await SnapshotAsync(w.T, TwoUsers.ProjectA));
        Assert.Equal(beforeB, await SnapshotAsync(w.T, TwoUsers.ProjectB));
    }

    [Fact]
    public async Task As_field_and_line_in_Bs_sowing_give_the_same_400_as_unknown_ones()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var beforeA = await SnapshotAsync(w.T, TwoUsers.ProjectA);

        SowingRequest WithField(int id) { var r = TestServices.SowRequest((w.LotB, 1)); r.FieldId = id; return r; }
        var field = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, WithField(w.T.AFieldId)));
        var fieldUnknown = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, WithField(987654)));
        Assert.Equal((400, "field_not_found"), (field.StatusCode, field.Code));
        Assert.Equal((fieldUnknown.Code, fieldUnknown.Field, fieldUnknown.Message), (field.Code, field.Field, field.Message));

        var aLine = (await s.Db.Lines.AsNoTracking().FirstAsync(l => l.ProjectId == TwoUsers.ProjectA && !l.IsFounders)).Id;
        SowingRequest WithLine(int id) { var r = TestServices.SowRequest((w.LotB, 1)); r.LineId = id; return r; }
        var line = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, WithLine(aLine)));
        var lineUnknown = await Thrown(() => s.Sowings.SowAsync(TwoUsers.ProjectB, WithLine(987654)));
        Assert.Equal("line_not_found", line.Code);
        Assert.Equal((lineUnknown.Code, lineUnknown.Field, lineUnknown.Message), (line.Code, line.Field, line.Message));

        Assert.Equal(beforeA, await SnapshotAsync(w.T, TwoUsers.ProjectA));
        Assert.Equal(0, await s.Db.Sowings.CountAsync(x => x.ProjectId == TwoUsers.ProjectB));
    }

    [Fact]
    public async Task A_tags_ids_and_notes_never_show_up_in_Bs_sowing_answers()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var preview = await s.Sowings.PreviewAsync(TwoUsers.ProjectB, TestServices.SowRequest((w.LotB, 3)));
        var made = await s.Sowings.SowAsync(TwoUsers.ProjectB, TestServices.SowRequest((w.LotB, 3)));
        var history = await s.SeedLots.GetSowingsAsync(TwoUsers.ProjectB, w.LotB, new SowingHistoryQuery());

        var json = JsonSerializer.Serialize(new { preview, made, history });
        var aTags = await s.Db.ProjectItems.Where(i => i.ProjectId == TwoUsers.ProjectA).Select(i => i.Tag).ToListAsync();
        foreach (var secret in aTags.Append(TwoUsers.SecretTag).Append("A shelf").Append("Roma A"))
        {
            Assert.DoesNotContain(secret, json);
        }
        Assert.Equal(TwoUsers.ProjectB, made.ProjectId);
        Assert.All(made.Populations, p => Assert.Equal("Roma B", p.LineName));
    }

    [Fact]
    public async Task The_same_request_id_works_independently_for_two_users_and_B_cannot_replay_As_sowing()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var request = TestServices.SowRequest((w.LotB, 2));
        request.ClientRequestId = w.SowingA.ClientRequestId;   // A's own request id

        var b = await s.Sowings.SowAsync(TwoUsers.ProjectB, request);

        Assert.False(b.Replayed);
        Assert.NotEqual(w.SowingA.Id, b.Id);
        Assert.Equal(TwoUsers.ProjectB, b.ProjectId);
        Assert.Equal(1, await s.Db.Sowings.CountAsync(x => x.ProjectId == TwoUsers.ProjectA));
    }

    [Fact]
    public void No_admin_only_route_reaches_the_sowing_service()
    {
        var admin = typeof(SeedsBank.Server.Controllers.SowingsController).Assembly.GetTypes()
            .Where(t => typeof(Microsoft.AspNetCore.Mvc.ControllerBase).IsAssignableFrom(t))
            .Where(t => t.GetCustomAttributes(true).OfType<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>().Any(a => a.Policy == "AdminOnly")
                || t.GetMethods().Any(m => m.GetCustomAttributes(true).OfType<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>().Any(a => a.Policy == "AdminOnly")))
            .ToList();
        var injected = admin.SelectMany(t => t.GetConstructors().SelectMany(c => c.GetParameters()).Select(p => p.ParameterType)).Distinct().ToList();
        Assert.DoesNotContain(typeof(ISowingService), injected);
    }
}
