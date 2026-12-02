using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Services;

// What happens to a plant's selection decisions when the plant moves to
// another population or is deleted (in-memory provider; the same cases run
// against Postgres in SelectionPostgresTests).
public class SelectionDecisionDataTests
{
    private static async Task<(TestServices S, string P, PlantDto A, PlantDto B, CreatePlantsResponse F1)> SetupAsync()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: 2);
        return (s, p, a, b, f1);
    }

    private static SelectionDecision Decision(string project, PlantDto plant, string decision = "keep") =>
        new() { ProjectId = project, PlantId = plant.PlantId, PopulationId = plant.PopulationId, Decision = decision, Note = "n", DecidedAt = DateTime.UtcNow };

    [Fact]
    public async Task Moving_a_plant_to_another_population_deletes_its_decisions_for_the_old_one_only()
    {
        var (s, p, _, _, f1) = await SetupAsync();
        var c = await s.FounderAsync(p);
        var d = await s.FounderAsync(p);
        var moving = f1.Plants[0];
        var staying = f1.Plants[1];
        var founderDecision = Decision(p, c, "maybe");
        s.Db.SelectionDecisions.AddRange(Decision(p, moving), Decision(p, staying, "discard"), founderDecision);
        await s.Db.SaveChangesAsync();

        await s.Plants.UpdateParentsAsync(p, moving.PlantId,
            new UpdateParentsRequest { MotherPlantId = c.PlantId, FatherPlantId = d.PlantId, Version = moving.Version, NewLineName = "Other" });

        var rows = await s.Db.SelectionDecisions.AsNoTracking().ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.DoesNotContain(rows, r => r.PlantId == moving.PlantId);
        Assert.Contains(rows, r => r.PlantId == staying.PlantId && r.Decision == "discard");
        Assert.Contains(rows, r => r.PlantId == c.PlantId && r.Decision == "maybe");
    }

    [Fact]
    public async Task Editing_the_parents_without_changing_the_population_keeps_the_decision()
    {
        var (s, p, a, b, f1) = await SetupAsync();
        var plant = f1.Plants[0];
        s.Db.SelectionDecisions.Add(Decision(p, plant));
        await s.Db.SaveChangesAsync();

        // Same parents and the same line: the plant stays in its population.
        await s.Plants.UpdateParentsAsync(p, plant.PlantId,
            new UpdateParentsRequest { MotherPlantId = b.PlantId, FatherPlantId = a.PlantId, Version = plant.Version, LineId = f1.Line.Id });

        Assert.Equal(plant.PopulationId, (await s.Plants.GetPlantAsync(p, plant.PlantId))!.PopulationId);
        Assert.Single(await s.Db.SelectionDecisions.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task Deleting_a_plant_removes_its_decisions_and_no_others()
    {
        var (s, p, _, _, f1) = await SetupAsync();
        s.Db.SelectionDecisions.AddRange(Decision(p, f1.Plants[0]), Decision(p, f1.Plants[1]));
        await s.Db.SaveChangesAsync();

        Assert.Equal(DeletePlantStatus.Deleted, (await s.Plants.DeleteAsync(p, f1.Plants[0].PlantId, confirm: true)).Status);

        var rows = await s.Db.SelectionDecisions.AsNoTracking().ToListAsync();
        Assert.Equal(f1.Plants[1].PlantId, Assert.Single(rows).PlantId);
    }
}
