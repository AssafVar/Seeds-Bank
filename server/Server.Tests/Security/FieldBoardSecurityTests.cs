using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Security;

// The cross-project field reads on the real services: breeder B (attacker)
// against breeder A's fields and logs.
public class FieldBoardSecurityTests
{
    private static FieldBoardController As(TwoUsers t, string userId, bool isAdmin = false)
    {
        var controller = new FieldBoardController(t.S.Board, t.S.Projects);
        ControllerTestHelpers.SetUser(controller, userId, isAdmin);
        return controller;
    }

    private static async Task LogOnAsync(TwoUsers t, int fieldId, string note)
    {
        var worker = new Worker { Name = "Worker of " + note, HourlyRate = 10, CreatedAt = DateTime.UtcNow };
        t.S.Db.Workers.Add(worker);
        await t.S.Db.SaveChangesAsync();
        t.S.Db.FieldWorkLogs.Add(new FieldWorkLog
        {
            FieldId = fieldId, WorkerId = worker.Id, WorkDate = DateTime.UtcNow.Date, HoursWorked = 2,
            HourlyRateAtEntry = 10, Note = note, CreatedAt = DateTime.UtcNow,
        });
        await t.S.Db.SaveChangesAsync();
    }

    [Fact]
    public async Task B_sees_only_their_own_fields_and_logs()
    {
        var t = await TwoUsers.CreateAsync();
        await LogOnAsync(t, t.AFieldId, "secret note of A");
        await LogOnAsync(t, t.BFieldId, "note of B");
        var controller = As(t, TwoUsers.UserB);

        var board = Assert.IsType<FieldBoardDto>(Assert.IsType<OkObjectResult>(await controller.GetBoard(TwoUsers.UserB)).Value);
        var logs = Assert.IsType<List<RecentWorkLogDto>>(Assert.IsType<OkObjectResult>(await controller.GetRecentWorkLogs(TwoUsers.UserB)).Value);

        Assert.Equal(new[] { t.BFieldId }, board.Items.Select(f => f.Id));
        Assert.Equal(new[] { "note of B" }, logs.Select(l => l.Note));
        var json = JsonSerializer.Serialize(new { board, logs });
        Assert.DoesNotContain("Secret field of A", json);
        Assert.DoesNotContain("secret note of A", json);
        Assert.DoesNotContain(TwoUsers.ProjectA, json);
    }

    [Fact]
    public async Task Another_users_project_id_gives_the_same_404_as_a_missing_one()
    {
        var t = await TwoUsers.CreateAsync();
        var controller = As(t, TwoUsers.UserB);

        Assert.IsType<NotFoundResult>(await controller.GetBoard(TwoUsers.UserB, TwoUsers.ProjectA));
        Assert.IsType<NotFoundResult>(await controller.GetBoard(TwoUsers.UserB, "no-such-project"));
        Assert.IsType<NotFoundResult>(await controller.GetRecentWorkLogs(TwoUsers.UserB, TwoUsers.ProjectA));
        Assert.IsType<NotFoundResult>(await controller.GetRecentWorkLogs(TwoUsers.UserB, "no-such-project"));
    }

    [Fact]
    public async Task Another_users_id_in_the_route_is_403_even_for_an_admin()
    {
        var t = await TwoUsers.CreateAsync();

        Assert.IsType<ForbidResult>(await As(t, TwoUsers.UserB).GetBoard(TwoUsers.UserA));
        Assert.IsType<ForbidResult>(await As(t, TwoUsers.UserB).GetRecentWorkLogs(TwoUsers.UserA));
        Assert.IsType<ForbidResult>(await As(t, "admin-1", isAdmin: true).GetBoard(TwoUsers.UserA));
        Assert.IsType<ForbidResult>(await As(t, "admin-1", isAdmin: true).GetRecentWorkLogs(TwoUsers.UserA));
    }

    [Fact]
    public async Task The_owner_can_narrow_to_their_own_project()
    {
        var t = await TwoUsers.CreateAsync();

        var result = await As(t, TwoUsers.UserB).GetBoard(TwoUsers.UserB, TwoUsers.ProjectB2);

        var board = Assert.IsType<FieldBoardDto>(Assert.IsType<OkObjectResult>(result).Value);
        Assert.Empty(board.Items);
    }
}
