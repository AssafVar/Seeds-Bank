using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B reads or writes decisions with A's population and plant ids. A's
// data must not change or show up, and every answer is the one for an id that
// does not exist. (Wrong userId, foreign project and admin on every route:
// RouteSweepTests.)
public class SelectionOwnershipTests
{
    private static readonly RankingQuery Q = new(1, 500, null, null, null);

    private static async Task<(TwoUsers T, int PopA)> WithDecisionsAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var popA = t.AF1.Plants[0].PopulationId;
        await t.S.Selection.SetDecisionAsync(TwoUsers.ProjectA, popA, t.AF1.Plants[0].PlantId, new SetDecisionRequest { Decision = "keep", Note = "A secret note" });
        await t.S.Selection.SetDecisionAsync(TwoUsers.ProjectA, popA, t.AF1.Plants[1].PlantId, new SetDecisionRequest { Decision = "discard" });
        return (t, popA);
    }

    [Fact]
    public async Task B_cannot_read_As_ranking_or_kept_list_through_B_projects()
    {
        var (t, popA) = await WithDecisionsAsync();

        Assert.Null(await t.S.Selection.GetRankingAsync(TwoUsers.ProjectB, popA, Q));
        Assert.Null(await t.S.Selection.GetRankingAsync(TwoUsers.ProjectB2, popA, Q));
        Assert.Null(await t.S.Selection.GetKeptPageAsync(TwoUsers.ProjectB, popA, 1, 50));
        // B's own population ranks B's plants only.
        var own = (await t.S.Selection.GetRankingAsync(TwoUsers.ProjectB, t.B1.PopulationId, Q))!;
        var json = System.Text.Json.JsonSerializer.Serialize(own);
        Assert.DoesNotContain(TwoUsers.SecretTag, json);
        Assert.DoesNotContain("A secret note", json);
        Assert.DoesNotContain(t.AF1.Plants[0].PlantId, json);
    }

    [Fact]
    public async Task B_cannot_set_clear_or_bulk_As_plants_and_nothing_changes()
    {
        var (t, popA) = await WithDecisionsAsync();
        var before = await t.SnapshotOfAAsync();
        var aPlant = t.AF1.Plants[0].PlantId;

        // A's population and A's plants, through each of B's projects.
        Assert.Null(await t.S.Selection.SetDecisionAsync(TwoUsers.ProjectB, popA, aPlant, new SetDecisionRequest { Decision = "discard", Note = "hijack" }));
        Assert.False(await t.S.Selection.ClearDecisionAsync(TwoUsers.ProjectB, popA, aPlant));
        Assert.Null(await t.S.Selection.BulkAsync(TwoUsers.ProjectB, popA,
            new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = aPlant, Decision = null } } }));
        // B's own population with A's plant id: also "not found", never a 409 that confirms the id.
        Assert.Null(await t.S.Selection.SetDecisionAsync(TwoUsers.ProjectB, t.B1.PopulationId, aPlant, new SetDecisionRequest { Decision = "keep" }));
        Assert.False(await t.S.Selection.ClearDecisionAsync(TwoUsers.ProjectB, t.B1.PopulationId, aPlant));
        Assert.Null(await t.S.Selection.BulkAsync(TwoUsers.ProjectB, t.B1.PopulationId,
            new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = t.B1.PlantId, Decision = "keep" }, new BulkDecisionItem { PlantId = aPlant, Decision = "keep" } } }));

        Assert.Equal(before, await t.SnapshotOfAAsync());
        Assert.Empty(await t.S.Db.SelectionDecisions.Where(d => d.ProjectId == TwoUsers.ProjectB).ToListAsync());
    }

    [Fact]
    public async Task A_decision_row_is_always_written_with_the_callers_project()
    {
        var t = await TwoUsers.CreateAsync();

        await t.S.Selection.SetDecisionAsync(TwoUsers.ProjectB, t.B1.PopulationId, t.B1.PlantId, new SetDecisionRequest { Decision = "keep" });
        await t.S.Selection.BulkAsync(TwoUsers.ProjectB, t.B1.PopulationId,
            new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = t.B2.PlantId, Decision = "maybe" } } });

        var rows = await t.S.Db.SelectionDecisions.ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, r => Assert.Equal(TwoUsers.ProjectB, r.ProjectId));
    }

    [Fact]
    public async Task The_ranking_uses_only_the_callers_traits_and_never_a_foreign_trait_target()
    {
        var (t, popA) = await WithDecisionsAsync();
        // B sets a heavy target on B's own trait; A's trait must stay out of B's ranking and vice versa.
        await t.S.Traits.SetTargetAsync(TwoUsers.ProjectB, t.BTrait.Id, new TraitTargetRequest { Weight = 5, CutMin = 1 });

        var a = (await t.S.Selection.GetRankingAsync(TwoUsers.ProjectA, popA, Q))!;
        var b = (await t.S.Selection.GetRankingAsync(TwoUsers.ProjectB, t.B1.PopulationId, Q))!;

        Assert.Empty(a.Traits);
        Assert.Equal(t.BTrait.Id, Assert.Single(b.Traits).TraitId);
    }

    [Fact]
    public async Task The_kept_read_for_steps_5_and_6_is_scoped_by_project_and_population()
    {
        var (t, popA) = await WithDecisionsAsync();

        Assert.Single(await t.S.Selection.GetKeptPlantsAsync(TwoUsers.ProjectA, popA));
        Assert.Empty(await t.S.Selection.GetKeptPlantsAsync(TwoUsers.ProjectB, popA));
        Assert.Empty(await t.S.Selection.GetKeptPlantsAsync(TwoUsers.ProjectA, t.B1.PopulationId));
    }
}
