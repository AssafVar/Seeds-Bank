using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Seeds;

// The Inventory's "Becomes" must be what the placement preview says for the
// same parents (it is the same planner), including for a line that has a successor.
public class SeedPlacementTests
{
    private const string P = "p1";

    private static async Task AssertSameAsPreviewAsync(TestServices s, PlantDto plant, int population)
    {
        await s.KeepAsync(P, population, plant);
        var pollination = (await s.SelfAsync(P, population, new[] { plant })).Pollinations[0];
        await s.Pollinations.AddLotAsync(P, pollination.Id, new SeedLotRequest { SeedCount = 5 });

        var row = (await s.SeedLots.GetInventoryAsync(P, new SeedLotQuery { PollinationId = pollination.Id })).Items.Single();
        var preview = await s.Plants.PreviewAsync(P, new PlacementPreviewQuery { MotherPlantId = plant.PlantId, FatherPlantId = plant.PlantId });

        Assert.NotNull(row.Becomes);
        Assert.Equal(preview.Line.Name, row.Becomes!.LineName);
        Assert.Equal(preview.StartsNewLine, row.Becomes.StartsNewLine);
        Assert.Equal(preview.Label, row.Becomes.Label);
        Assert.Equal("S", row.Becomes.Kind);
    }

    [Fact]
    public async Task A_founder_self_matches_the_preview()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", P);
        var founder = await s.FounderAsync(P);
        await AssertSameAsPreviewAsync(s, founder, founder.PopulationId);
    }

    [Fact]
    public async Task An_F1_self_matches_the_preview()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", P);
        var f1 = await s.CrossAsync(P, await s.FounderAsync(P), await s.FounderAsync(P), "Roma", count: 2);
        await AssertSameAsPreviewAsync(s, f1.Plants[0], f1.Plants[0].PopulationId);
    }

    [Fact]
    public async Task A_self_whose_line_has_a_successor_matches_the_preview()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", P);
        var f1 = await s.CrossAsync(P, await s.FounderAsync(P), await s.FounderAsync(P), "Roma", count: 2);
        var renamed = await s.Lines.RenameLineAsync(P, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });
        Assert.NotNull(renamed!.OldLine.SuccessorLineId);

        await AssertSameAsPreviewAsync(s, f1.Plants[0], f1.Plants[0].PopulationId);
        var row = (await s.SeedLots.GetInventoryAsync(P, new SeedLotQuery())).Items.Single();
        Assert.Equal("Roma Classic", row.Becomes!.LineName);
    }
}
