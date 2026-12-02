using SeedsBank.Server.DTOs;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B sets targets on A's trait, or uses A's option ids. A's data must
// not change and the answer must be the one for an id that does not exist.
// (The route sweeps in RouteSweepTests and AdminRoutesSweepTests cover the
// 403 for a wrong userId, the 404 for a foreign project and the admin answers
// of the target route.)
public class TraitTargetOwnershipTests
{
    [Fact]
    public async Task Setting_the_target_of_a_trait_of_another_users_project_is_not_found_and_changes_nothing()
    {
        var t = await TwoUsers.CreateAsync();
        var before = await t.S.Traits.GetTraitAsync(TwoUsers.ProjectA, t.ATrait.Id);

        // B's own project with A's trait id, B's other project, and the real project of A's trait.
        Assert.Null(await t.S.Traits.SetTargetAsync(TwoUsers.ProjectB, t.ATrait.Id, new TraitTargetRequest { Weight = 5, CutMin = 1 }));
        Assert.Null(await t.S.Traits.SetTargetAsync(TwoUsers.ProjectB2, t.ATrait.Id, new TraitTargetRequest { Weight = 5 }));
        Assert.Null(await t.S.Traits.SetTargetAsync(TwoUsers.ProjectB, 987654, new TraitTargetRequest { Weight = 5 }));

        var after = await t.S.Traits.GetTraitAsync(TwoUsers.ProjectA, t.ATrait.Id);
        Assert.Equal(before!.Target.Weight, after!.Target.Weight);
        Assert.Null(after.Target.UpdatedAt);
        Assert.Null(after.Target.CutMin);
    }

    [Fact]
    public async Task A_users_option_ids_of_another_project_are_refused_in_a_target()
    {
        var t = await TwoUsers.CreateAsync();
        var mine = await t.S.Traits.CreateAsync(TwoUsers.ProjectB, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "x" } });

        await TestServices.Rejects(() => t.S.Traits.SetTargetAsync(TwoUsers.ProjectB, mine.Id,
            new TraitTargetRequest { Weight = 1, DesiredOptionId = t.AColour.Options[0].Id }), "invalid_option", 400);
        await TestServices.Rejects(() => t.S.Traits.SetTargetAsync(TwoUsers.ProjectB, mine.Id,
            new TraitTargetRequest { Weight = 1, CutOptionId = t.AColour.Options[0].Id }), "invalid_option", 400);

        Assert.Equal(0, (await t.S.Traits.GetTraitAsync(TwoUsers.ProjectB, mine.Id))!.Target.Weight);
        Assert.Null((await t.S.Traits.GetTraitAsync(TwoUsers.ProjectA, t.AColour.Id))!.Target.DesiredOptionId);
    }
}
