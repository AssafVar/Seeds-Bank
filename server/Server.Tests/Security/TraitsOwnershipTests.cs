using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B (u2) uses A's trait, option, plant and observation ids against B's
// own projects. A's data must not change, and no answer may differ from the
// one for an id that does not exist.
public class TraitsOwnershipTests
{
    private static System.Text.Json.JsonElement J(string json) => Obs.J(json);

    // ---- traits ----

    [Fact]
    public async Task Get_update_delete_of_a_trait_of_another_users_project_is_not_found()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();

        Assert.Null(await t.S.Traits.GetTraitAsync(TwoUsers.ProjectB, t.ATrait.Id));
        Assert.Null(await t.S.Traits.UpdateAsync(TwoUsers.ProjectB, t.ATrait.Id, new UpdateTraitRequest { Name = "hacked", Archived = true }));
        Assert.Equal(DeleteTraitStatus.NotFound, (await t.S.Traits.DeleteAsync(TwoUsers.ProjectB, t.ATrait.Id, confirm: true)).Status);
        Assert.Equal(before, await t.SnapshotOfAAsync());
        Assert.NotNull(await t.S.Traits.GetTraitAsync(TwoUsers.ProjectA, t.ATrait.Id));
    }

    [Fact]
    public async Task A_trait_of_the_callers_other_project_is_not_found_either()
    {
        var t = await TwoUsers.CreateAsync();

        Assert.Null(await t.S.Traits.GetTraitAsync(TwoUsers.ProjectB2, t.BTrait.Id));
        Assert.Null(await t.S.Traits.UpdateAsync(TwoUsers.ProjectB2, t.BTrait.Id, new UpdateTraitRequest { Name = "moved" }));
        Assert.Equal(DeleteTraitStatus.NotFound, (await t.S.Traits.DeleteAsync(TwoUsers.ProjectB2, t.BTrait.Id, confirm: true)).Status);
        Assert.Equal("B weight", (await t.S.Traits.GetTraitAsync(TwoUsers.ProjectB, t.BTrait.Id))!.Name);
    }

    [Fact]
    public async Task Listing_traits_shows_only_the_projects_own()
    {
        var t = await TwoUsers.CreateAsync();

        Assert.Equal(new[] { "B weight" }, (await t.S.Traits.GetTraitsAsync(TwoUsers.ProjectB, true)).Select(x => x.Name));
        Assert.Empty(await t.S.Traits.GetTraitsAsync(TwoUsers.ProjectB2, true));
    }

    [Fact]
    public async Task Option_ids_of_another_trait_or_project_are_refused_when_editing_a_trait()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();
        var mine = await t.S.Traits.CreateAsync(TwoUsers.ProjectB, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "x" } });

        await TestServices.Rejects(() => t.S.Traits.UpdateAsync(TwoUsers.ProjectB, mine.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = t.AColour.Options[0].Id, Label = "stolen" } },
        }), PedigreeCodes.InvalidOption, 400);

        Assert.Equal(before, await t.SnapshotOfAAsync());
        Assert.Equal(new[] { "x" }, (await t.S.Traits.GetTraitAsync(TwoUsers.ProjectB, mine.Id))!.Options.Select(o => o.Label));
    }

    // ---- observations ----

    [Fact]
    public async Task A_trait_of_a_foreign_project_cannot_be_used_in_a_new_observation()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();

        // B's plant, A's trait: 404 for the whole request, nothing written.
        var result = await t.S.Observations.CreateAsync(TwoUsers.ProjectB, t.B1.PlantId, new CreateObservationsRequest
        {
            Items = new() { new ObservationInput { TraitId = t.ATrait.Id, Value = J("1") } },
        });

        Assert.Null(result);
        Assert.Equal(before, await t.SnapshotOfAAsync());
        Assert.Equal(1, await t.S.Db.PlantObservations.CountAsync(o => o.ProjectId == TwoUsers.ProjectB));
    }

    [Fact]
    public async Task A_plant_of_another_project_gets_404_for_every_observation_call()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();

        Assert.Null(await t.S.Observations.GetObservationsAsync(TwoUsers.ProjectB, t.AMother.PlantId, null, 1, 25));
        Assert.Null(await t.S.Observations.CreateAsync(TwoUsers.ProjectB, t.AMother.PlantId, new CreateObservationsRequest
        {
            Items = new() { new ObservationInput { TraitId = t.BTrait.Id, Value = J("1") } },
        }));
        Assert.Null(await t.S.Observations.UpdateAsync(TwoUsers.ProjectB, t.AMother.PlantId, t.AObservationId, new UpdateObservationRequest { Value = J("99") }));
        Assert.False(await t.S.Observations.DeleteAsync(TwoUsers.ProjectB, t.AMother.PlantId, t.AObservationId));
        Assert.Equal(before, await t.SnapshotOfAAsync());
    }

    [Fact]
    public async Task An_observation_id_of_another_plant_is_not_found_and_the_row_stays_as_it_was()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();

        // B's own project and plant, A's observation id.
        Assert.Null(await t.S.Observations.UpdateAsync(TwoUsers.ProjectB, t.B1.PlantId, t.AObservationId, new UpdateObservationRequest { Value = J("99") }));
        Assert.False(await t.S.Observations.DeleteAsync(TwoUsers.ProjectB, t.B1.PlantId, t.AObservationId));
        // The right project, the wrong plant (A's own father plant).
        Assert.Null(await t.S.Observations.UpdateAsync(TwoUsers.ProjectA, t.AFather.PlantId, t.AObservationId, new UpdateObservationRequest { Value = J("99") }));
        Assert.False(await t.S.Observations.DeleteAsync(TwoUsers.ProjectA, t.AFather.PlantId, t.AObservationId));

        Assert.Equal(before, await t.SnapshotOfAAsync());
    }

    [Fact]
    public async Task User_b_cannot_read_or_change_a_users_observations_through_b_routes()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.SnapshotOfAAsync();

        var page = await t.S.Observations.GetObservationsAsync(TwoUsers.ProjectB, t.B1.PlantId, null, 1, 100);
        Assert.Equal(new[] { t.BObservationId }, page!.Items.Select(o => o.Id));
        Assert.Null(await t.S.Observations.GetObservationsAsync(TwoUsers.ProjectB, t.B1.PlantId, t.ATrait.Id, 1, 25));

        // A's option id on B's own category trait: refused like any unknown option.
        var colour = await t.S.Traits.CreateAsync(TwoUsers.ProjectB, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "x" } });
        await TestServices.Rejects(() => t.S.Observations.CreateAsync(TwoUsers.ProjectB, t.B1.PlantId, new CreateObservationsRequest
        {
            Items = new() { new ObservationInput { TraitId = colour.Id, OptionId = t.AColour.Options[0].Id } },
        }), PedigreeCodes.InvalidOption, 400);

        Assert.Equal(before, await t.SnapshotOfAAsync());
    }

    [Fact]
    public async Task Another_plant_of_the_same_project_cannot_be_reached_through_a_different_plants_route()
    {
        var t = await TwoUsers.CreateAsync();
        await t.S.Observations.CreateAsync(TwoUsers.ProjectB, t.B2.PlantId, new CreateObservationsRequest
        {
            Items = new() { new ObservationInput { TraitId = t.BTrait.Id, Value = J("8") } },
        });
        var b2Observation = (await t.S.Observations.GetObservationsAsync(TwoUsers.ProjectB, t.B2.PlantId, null, 1, 25))!.Items.Single();

        Assert.Null(await t.S.Observations.UpdateAsync(TwoUsers.ProjectB, t.B1.PlantId, b2Observation.Id, new UpdateObservationRequest { Value = J("1") }));
        Assert.False(await t.S.Observations.DeleteAsync(TwoUsers.ProjectB, t.B1.PlantId, b2Observation.Id));
        Assert.Equal(8m, (await t.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == b2Observation.Id)).NumericValue);
    }

    // ---- plant list ----

    [Fact]
    public async Task Plant_lists_carry_only_their_own_projects_latest_values()
    {
        var t = await TwoUsers.CreateAsync();

        var a = await t.S.Plants.GetPlantAsync(TwoUsers.ProjectA, t.AMother.PlantId);
        var b = await t.S.Plants.GetPlantsAsync(TwoUsers.ProjectB, new PlantListQuery());

        Assert.Equal(new[] { t.ATrait.Id, t.AColour.Id }, a!.Traits.Select(x => x.TraitId));
        Assert.Equal(new[] { t.BTrait.Id }, b.Items.SelectMany(p => p.Traits).Select(x => x.TraitId));
        Assert.Null(await t.S.Plants.GetPlantAsync(TwoUsers.ProjectB, t.AMother.PlantId));
    }

    [Fact]
    public async Task Deleting_a_plant_or_a_trait_takes_only_that_projects_observations()
    {
        var t = await TwoUsers.CreateAsync();
        var aCount = await t.S.Db.PlantObservations.CountAsync(o => o.ProjectId == TwoUsers.ProjectA);

        await t.S.Traits.DeleteAsync(TwoUsers.ProjectB, t.BTrait.Id, confirm: true);

        Assert.Equal(0, await t.S.Db.PlantObservations.CountAsync(o => o.ProjectId == TwoUsers.ProjectB));
        Assert.Equal(aCount, await t.S.Db.PlantObservations.CountAsync(o => o.ProjectId == TwoUsers.ProjectA));
    }
}
