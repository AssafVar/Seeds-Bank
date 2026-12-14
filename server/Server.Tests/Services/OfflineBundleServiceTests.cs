using System.Text.Json;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Security;

namespace SeedsBank.Server.Tests.Services;

public class OfflineBundleServiceTests
{
    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private static async Task<(TestServices S, string P, List<PlantDto> Plants, TraitDefinition Weight, TraitDefinition Colour)> NewAsync(int plants)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var list = new List<PlantDto>();
        for (var i = 0; i < plants; i++) list.Add(await s.FounderAsync(p, $"T-{i:000}"));
        var weight = await s.AddTraitAsync(p, "Weight", "number");
        var colour = await s.AddTraitAsync(p, "Colour", "category", "Red", "Yellow");
        return (s, p, list, weight, colour);
    }

    [Fact]
    public async Task The_bundle_holds_the_populations_plants_live_traits_latest_values_and_photo_counts()
    {
        var (s, p, plants, weight, colour) = await NewAsync(3);
        var old = await s.AddTraitAsync(p, "Retired", "number");
        await s.ScoreAsync(p, new[] { plants[0] }, weight, 5);
        await s.ScoreAsync(p, new[] { plants[0] }, old, 1);
        await s.ScoreAsync(p, new[] { plants[1] }, colour, "Yellow");
        old.IsArchived = true;
        await s.Db.SaveChangesAsync();
        s.Db.PlantPhotos.Add(new PlantPhoto
        {
            ProjectId = p, PhotoId = Guid.NewGuid(), PlantId = plants[0].PlantId, TakenOn = new DateOnly(2026, 6, 1),
            ObjectKey = "k/1", ThumbKey = "k/1-t", Width = 1, Height = 1, Bytes = 1, CreatedAt = DateTime.UtcNow,
        });
        await s.Db.SaveChangesAsync();

        var bundle = (await s.Bundles.GetBundleAsync(p, plants[0].PopulationId, 1, 500))!;

        Assert.Equal(p, bundle.ProjectId);
        Assert.Equal(plants[0].PopulationId, bundle.Population.Id);
        Assert.Equal(new[] { "Weight", "Colour" }, bundle.Traits.Select(t => t.Name));
        Assert.Equal(new[] { "Red", "Yellow" }, bundle.Traits[1].Options.Select(o => o.Label));
        Assert.Equal(new[] { "T-000", "T-001", "T-002" }, bundle.Plants.Items.Select(i => i.Tag));
        Assert.Equal(3, bundle.Plants.TotalCount);
        var first = bundle.Plants.Items[0];
        Assert.Equal(new[] { weight.Id }, first.Traits.Select(t => t.TraitId));   // the archived trait's value is not offered
        Assert.Equal(1, first.PhotoCount);
        Assert.Equal("Yellow", bundle.Plants.Items[1].Traits.Single().OptionLabel);
        Assert.Equal(0, bundle.Plants.Items[2].PhotoCount);
        Assert.Equal(plants[0].Version, first.Version);
    }

    [Fact]
    public async Task Paging_is_stable_and_complete_across_pages_and_every_page_carries_the_traits()
    {
        var (s, p, plants, _, _) = await NewAsync(7);
        var population = plants[0].PopulationId;

        var pages = new List<OfflineBundleDto>();
        for (var page = 1; page <= 3; page++) pages.Add((await s.Bundles.GetBundleAsync(p, population, page, 3))!);

        Assert.Equal(new[] { 3, 3, 1 }, pages.Select(b => b.Plants.Items.Count));
        Assert.Equal(
            Enumerable.Range(0, 7).Select(i => $"T-{i:000}"),
            pages.SelectMany(b => b.Plants.Items).Select(i => i.Tag));
        Assert.All(pages, b => Assert.Equal((7, 3), (b.Plants.TotalCount, b.Plants.PageSize)));
        Assert.All(pages, b => Assert.Equal(2, b.Traits.Count));
        Assert.Equal(3, pages[0].Plants.TotalPages);
    }

    [Theory]
    [InlineData(0, 0, 1, 1)]
    [InlineData(-5, 100000, 1, 500)]
    [InlineData(2, 501, 2, 500)]
    [InlineData(1, 500, 1, 500)]
    public async Task Paging_input_is_clamped_to_page_1_and_pageSize_1_to_500(int page, int pageSize, int expectedPage, int expectedSize)
    {
        var (s, p, plants, _, _) = await NewAsync(1);

        var bundle = (await s.Bundles.GetBundleAsync(p, plants[0].PopulationId, page, pageSize))!;

        Assert.Equal((expectedPage, expectedSize), (bundle.Plants.Page, bundle.Plants.PageSize));
    }

    [Fact]
    public async Task Another_projects_population_is_null_the_same_as_one_that_does_not_exist()
    {
        var (s, p, plants, _, _) = await NewAsync(1);
        var p2 = await s.ProjectAsync("u2", "p2");
        var other = await s.FounderAsync(p2);

        Assert.Null(await s.Bundles.GetBundleAsync(p, other.PopulationId, 1, 500));
        Assert.Null(await s.Bundles.GetBundleAsync(p, 999999, 1, 500));
        Assert.NotNull(await s.Bundles.GetBundleAsync(p, plants[0].PopulationId, 1, 500));
    }

    [Fact]
    public async Task Nothing_of_another_project_or_user_and_no_extra_fields_are_in_the_answer()
    {
        var t = await TwoUsers.CreateAsync();
        var population = t.B1.PopulationId;

        var bundle = (await t.S.Bundles.GetBundleAsync(TwoUsers.ProjectB, population, 1, 500))!;
        var json = JsonSerializer.Serialize(bundle);

        Assert.DoesNotContain(TwoUsers.SecretTag, json);
        Assert.DoesNotContain("Secret field of A", json);
        Assert.DoesNotContain(TwoUsers.ProjectA, json);
        Assert.DoesNotContain(TwoUsers.UserA, json);
        Assert.DoesNotContain(t.ATrait.Name, json);
        Assert.DoesNotContain("@", json);
        foreach (var forbidden in new[] { "email", "userId", "weight\":", "desiredOption", "cutMin", "objectKey", "thumbKey", "url" })
        {
            Assert.DoesNotContain(forbidden, json, StringComparison.OrdinalIgnoreCase);
        }
        Assert.All(bundle.Plants.Items, i => Assert.NotEqual(t.AMother.PlantId, i.PlantId));
    }

    [Fact]
    public async Task Only_this_populations_plants_are_listed()
    {
        var t = await TwoUsers.CreateAsync();
        var f1Population = t.AF1.Plants[0].PopulationId;

        var bundle = (await t.S.Bundles.GetBundleAsync(TwoUsers.ProjectA, f1Population, 1, 500))!;

        Assert.Equal(t.AF1.Plants.Select(x => x.PlantId).Order(), bundle.Plants.Items.Select(i => i.PlantId).Order());
        Assert.DoesNotContain(bundle.Plants.Items, i => i.PlantId == t.AMother.PlantId);
    }

    [Fact]
    public async Task The_server_time_is_the_clock_and_an_empty_population_is_an_empty_page()
    {
        var (s, p, plants, _, _) = await NewAsync(1);
        var now = new DateTimeOffset(2026, 12, 14, 9, 30, 0, TimeSpan.Zero);
        var service = new OfflineBundleService(s.Db, new FixedTime(now));

        var bundle = (await service.GetBundleAsync(p, plants[0].PopulationId, 5, 500))!;

        Assert.Equal(now.UtcDateTime, bundle.ServerTime);
        Assert.Empty(bundle.Plants.Items);
        Assert.Equal(1, bundle.Plants.TotalCount);
    }

    [Fact]
    public async Task A_value_of_an_archived_trait_is_not_in_the_bundle_and_neither_is_the_trait()
    {
        var (s, p, plants, weight, _) = await NewAsync(1);
        var retired = await s.AddTraitAsync(p, "Retired", "number");
        await s.ScoreAsync(p, plants, retired, 77);
        await s.ScoreAsync(p, plants, weight, 5);
        retired.IsArchived = true;
        await s.Db.SaveChangesAsync();

        var bundle = (await s.Bundles.GetBundleAsync(p, plants[0].PopulationId, 1, 500))!;

        Assert.DoesNotContain(bundle.Traits, t => t.Id == retired.Id);
        Assert.DoesNotContain(bundle.Plants.Items.SelectMany(i => i.Traits), t => t.TraitId == retired.Id);
        Assert.Contains(bundle.Plants.Items.SelectMany(i => i.Traits), t => t.TraitId == weight.Id);
        // Check the values themselves: a substring search over the whole JSON also hits serverTime
        // (e.g. "...24.3177135Z" contains "77") and made this test flaky.
        Assert.DoesNotContain(bundle.Plants.Items.SelectMany(i => i.Traits),
            t => Convert.ToString(t.Value, System.Globalization.CultureInfo.InvariantCulture) == "77");
    }
}
