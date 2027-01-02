using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Tests.Controllers;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Step 9, S5 (R-S5-1, A18): breeder B reads the AI groups with A's population, trait and plant ids. Nothing of A's
// shows up, every answer is the one for an id that does not exist, and an admin gets no path in. (Wrong userId,
// foreign project, admin and no token on both routes: RouteSweepTests.)
public class GroupsOwnershipTests
{
    private const string AReason = "SECRET-A-REASON";

    // A: an AI colour trait with a confirmed and an unconfirmed value, a photo; B: its own plants and trait.
    private static async Task<(TwoUsers T, int PopA, TraitDefinition AColourTrait, TraitDefinition BTrait, Guid APhoto)> NewAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var popA = t.AF1.Plants[0].PopulationId;
        var aColour = await t.S.Db.TraitDefinitions.SingleAsync(x => x.Id == t.AColour.Id);
        aColour.AiSuggest = true;
        var bTrait = await t.S.AddTraitAsync(TwoUsers.ProjectB, "B flag", TraitTypes.Boolean);
        bTrait.AiSuggest = true;
        await t.S.Db.SaveChangesAsync();
        var red = await t.S.Db.TraitOptions.AsNoTracking().FirstAsync(o => o.TraitId == aColour.Id);
        t.S.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = TwoUsers.ProjectA, PlantId = t.AF1.Plants[0].PlantId, TraitId = aColour.Id, OptionId = red.Id, ObservedOn = new DateOnly(2026, 6, 1),
            Source = ObservationSources.AiSuggested, Confirmed = false, AiConfidence = "high", AiReason = AReason, CreatedAt = DateTime.UtcNow,
        });
        var photo = new PlantPhoto
        {
            ProjectId = TwoUsers.ProjectA, PhotoId = Guid.NewGuid(), PlantId = t.AF1.Plants[0].PlantId, TakenOn = new DateOnly(2026, 6, 1),
            ObjectKey = "a/k", ThumbKey = "a/t", Width = 1, Height = 1, Bytes = 1, CreatedAt = DateTime.UtcNow,
        };
        t.S.Db.PlantPhotos.Add(photo);
        await t.S.Db.SaveChangesAsync();
        return (t, popA, aColour, bTrait, photo.PhotoId);
    }

    private static string Json(object? o) => JsonSerializer.Serialize(o);

    [Fact]
    public async Task B_cannot_read_As_groups_or_members_through_any_of_B_projects()
    {
        var (t, popA, aColour, _, _) = await NewAsync();
        var before = await t.SnapshotOfAAsync();

        foreach (var project in new[] { TwoUsers.ProjectB, TwoUsers.ProjectB2 })
        {
            Assert.Null(await t.S.Groups.GetGroupsAsync(project, popA, null));
            Assert.Null(await t.S.Groups.GetGroupsAsync(project, popA, aColour.Id.ToString()));
            Assert.Null(await t.S.Groups.GetGroupPlantsAsync(project, popA, null, "unsure", 1, 100));
        }
        Assert.Equal(before, await t.SnapshotOfAAsync());
    }

    [Fact]
    public async Task B_using_As_trait_id_on_its_own_population_gets_the_same_404_as_an_unknown_trait()
    {
        var (t, _, aColour, _, _) = await NewAsync();

        var foreign = await TestServices.Rejects(() => t.S.Groups.GetGroupsAsync(TwoUsers.ProjectB, t.B1.PopulationId, aColour.Id.ToString()), "trait_not_found", 404);
        var missing = await TestServices.Rejects(() => t.S.Groups.GetGroupsAsync(TwoUsers.ProjectB, t.B1.PopulationId, "999999"), "trait_not_found", 404);
        await TestServices.Rejects(() => t.S.Groups.GetGroupPlantsAsync(TwoUsers.ProjectB, t.B1.PopulationId, aColour.Id.ToString(), "unsure", 1, 10), "trait_not_found", 404);

        Assert.Equal(missing.Message, foreign.Message);
        Assert.Equal(missing.Field, foreign.Field);
    }

    [Fact]
    public async Task B_own_groups_contain_none_of_As_plants_tags_photos_reasons_or_ids()
    {
        var (t, _, _, bTrait, aPhoto) = await NewAsync();
        await t.S.ScoreAsync(TwoUsers.ProjectB, new[] { t.B1 }, bTrait, true);

        var summary = await t.S.Groups.GetGroupsAsync(TwoUsers.ProjectB, t.B1.PopulationId, null);
        var members = await t.S.Groups.GetGroupPlantsAsync(TwoUsers.ProjectB, t.B1.PopulationId, null, "unsure", 1, 100);
        var json = Json(summary) + Json(members);

        Assert.Equal(1, summary!.Groups.Sum(g => g.PlantCount));
        Assert.DoesNotContain(TwoUsers.SecretTag, json);
        Assert.DoesNotContain(AReason, json);
        Assert.DoesNotContain(aPhoto.ToString(), json);
        Assert.DoesNotContain("A colour", json);
        foreach (var a in t.AF1.Plants) Assert.DoesNotContain(a.PlantId, json);
    }

    [Fact]
    public async Task B_cannot_use_a_population_of_its_other_project_either()
    {
        var (t, _, _, bTrait, _) = await NewAsync();

        // B's second project has its own founders population; asking for it through the first project is a 404 too.
        Assert.Null(await t.S.Groups.GetGroupsAsync(TwoUsers.ProjectB, t.B2Founder.PopulationId, bTrait.Id.ToString()));
    }

    // ---- controller: the order of the gate and the filter ----

    private static GroupsController Controller(TwoUsers t, string caller, bool admin = false)
    {
        var c = new GroupsController(t.S.Groups, t.S.Projects);
        ControllerTestHelpers.SetUser(c, caller, admin);
        return c;
    }

    [Fact]
    public async Task The_controller_gives_B_a_plain_404_for_As_project_and_population_and_a_403_for_an_admin()
    {
        var (t, popA, aColour, _, _) = await NewAsync();

        Assert.IsType<NotFoundResult>(await Controller(t, TwoUsers.UserB).GetGroups(TwoUsers.UserB, TwoUsers.ProjectA, popA));
        Assert.IsType<NotFoundResult>(await Controller(t, TwoUsers.UserB).GetGroupPlants(TwoUsers.UserB, TwoUsers.ProjectA, popA, key: "unsure"));
        Assert.IsType<NotFoundResult>(await Controller(t, TwoUsers.UserB).GetGroups(TwoUsers.UserB, TwoUsers.ProjectB, popA));
        Assert.IsType<NotFoundResult>(await Controller(t, TwoUsers.UserB).GetGroupPlants(TwoUsers.UserB, TwoUsers.ProjectB, popA, key: "unsure"));
        Assert.IsType<ForbidResult>(await Controller(t, "admin-1", admin: true).GetGroups(TwoUsers.UserA, TwoUsers.ProjectA, popA, aColour.Id.ToString()));
        Assert.IsType<ForbidResult>(await Controller(t, "admin-1", admin: true).GetGroupPlants(TwoUsers.UserA, TwoUsers.ProjectA, popA, key: "unsure"));
        // The admin's own userId and A's project: the project is not the admin's, so 404, nothing of A's.
        Assert.IsType<NotFoundResult>(await Controller(t, "admin-1", admin: true).GetGroups("admin-1", TwoUsers.ProjectA, popA));
    }

    [Fact]
    public async Task The_controller_maps_a_foreign_trait_to_404_with_the_shared_body()
    {
        var (t, _, aColour, _, _) = await NewAsync();

        var result = Assert.IsType<ObjectResult>(await Controller(t, TwoUsers.UserB).GetGroups(TwoUsers.UserB, TwoUsers.ProjectB, t.B1.PopulationId, aColour.Id.ToString()));

        Assert.Equal(404, result.StatusCode);
        Assert.Equal("trait_not_found", result.Value!.GetType().GetProperty("code")!.GetValue(result.Value));
    }
}
