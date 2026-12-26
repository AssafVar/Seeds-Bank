using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Security;

// Step 9, S2: confirming an AI suggestion is the owner's act. Another breeder, an admin, and the wrong plant or
// project all get the same 404/403 as for any other observation write, and nothing changes.
public class ObservationConfirmOwnershipTests
{
    private static async Task<(TwoUsers T, long AiId)> WorldAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var row = new PlantObservation
        {
            ProjectId = TwoUsers.ProjectA, PlantId = t.AMother.PlantId, TraitId = t.AColour.Id, OptionId = t.AColour.Options[0].Id,
            ObservedOn = new DateOnly(2026, 6, 1), Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = DateTime.UtcNow,
        };
        t.S.Db.PlantObservations.Add(row);
        await t.S.Db.SaveChangesAsync();
        return (t, row.Id);
    }

    private static async Task<bool> StillUnconfirmedAsync(TwoUsers t, long id) =>
        !(await t.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == id)).Confirmed;

    private static ObservationsController Controller(TwoUsers t, string caller, bool admin = false)
    {
        var c = new ObservationsController(t.S.Observations, t.S.Projects);
        ControllerTestHelpers.SetUser(c, caller, admin);
        return c;
    }

    [Fact]
    public async Task The_owner_confirms_through_the_controller_with_a_200()
    {
        var (t, id) = await WorldAsync();

        var ok = Assert.IsType<OkObjectResult>(await Controller(t, TwoUsers.UserA).ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AMother.PlantId, id, null));

        Assert.True(Assert.IsType<ObservationDto>(ok.Value).Confirmed);
        Assert.False(await StillUnconfirmedAsync(t, id));
    }

    [Fact]
    public async Task Another_breeder_gets_403_with_As_user_id_and_404_with_their_own_id_and_nothing_changes()
    {
        var (t, id) = await WorldAsync();
        var b = Controller(t, TwoUsers.UserB);

        Assert.IsType<ForbidResult>(await b.ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AMother.PlantId, id, null));
        Assert.IsType<NotFoundResult>(await b.ConfirmObservation(TwoUsers.UserB, TwoUsers.ProjectA, t.AMother.PlantId, id, null));
        // B's own project with A's plant and observation ids: the service finds nothing.
        Assert.IsType<NotFoundResult>(await b.ConfirmObservation(TwoUsers.UserB, TwoUsers.ProjectB, t.AMother.PlantId, id, null));
        Assert.IsType<NotFoundResult>(await b.ConfirmObservation(TwoUsers.UserB, TwoUsers.ProjectB, t.B1.PlantId, id, new ConfirmObservationRequest { OptionId = 1 }));
        Assert.True(await StillUnconfirmedAsync(t, id));
    }

    [Fact]
    public async Task An_admin_gets_no_bypass()
    {
        var (t, id) = await WorldAsync();
        var admin = Controller(t, "admin-1", admin: true);

        Assert.IsType<ForbidResult>(await admin.ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AMother.PlantId, id, null));
        Assert.IsType<NotFoundResult>(await admin.ConfirmObservation("admin-1", TwoUsers.ProjectA, t.AMother.PlantId, id, null));
        Assert.True(await StillUnconfirmedAsync(t, id));
    }

    [Fact]
    public async Task The_owner_gets_404_for_a_typed_row_another_plants_row_and_a_missing_id()
    {
        var (t, id) = await WorldAsync();
        var a = Controller(t, TwoUsers.UserA);

        Assert.IsType<NotFoundResult>(await a.ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AMother.PlantId, t.AObservationId, null));   // typed
        Assert.IsType<NotFoundResult>(await a.ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AFather.PlantId, id, null));                 // another plant
        Assert.IsType<NotFoundResult>(await a.ConfirmObservation(TwoUsers.UserA, TwoUsers.ProjectA, t.AMother.PlantId, 987654, null));            // missing
        Assert.True(await StillUnconfirmedAsync(t, id));
    }
}
