using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Security;

// The field notebook routes on the real services: breeder B (attacker) against
// breeder A's fields and logs.
public class FieldNotebookSecurityTests
{
    private static FieldsController As(TwoUsers t, string userId)
    {
        var controller = new FieldsController(t.S.Fields, t.S.WorkLogs, t.S.Projects);
        ControllerTestHelpers.SetUser(controller, userId);
        return controller;
    }

    private static async Task<Worker> AddWorkerAsync(TwoUsers t)
    {
        var worker = new Worker { Name = "Alice", HourlyRate = 10, CreatedAt = DateTime.UtcNow };
        t.S.Db.Workers.Add(worker);
        await t.S.Db.SaveChangesAsync();
        return worker;
    }

    private static FieldWorkLogRequest Request(Worker w, string? note = null) =>
        new() { WorkerId = w.Id, WorkDate = DateTime.UtcNow, HoursWorked = 2, Note = note };

    [Fact]
    public async Task CreateWorkLog_with_another_users_field_id_in_own_project_returns_404_and_writes_nothing()
    {
        var t = await TwoUsers.CreateAsync();
        var worker = await AddWorkerAsync(t);

        // B's own userId and project, A's field id.
        var result = await As(t, TwoUsers.UserB).CreateWorkLog(TwoUsers.UserB, TwoUsers.ProjectB, t.AFieldId, Request(worker, "x"));

        Assert.IsType<NotFoundResult>(result);
        Assert.Empty(await t.S.Db.FieldWorkLogs.ToListAsync());
    }

    [Fact]
    public async Task CreateWorkLog_in_another_users_project_returns_the_same_404_as_a_missing_project()
    {
        var t = await TwoUsers.CreateAsync();
        var worker = await AddWorkerAsync(t);
        var controller = As(t, TwoUsers.UserB);

        var foreign = await controller.CreateWorkLog(TwoUsers.UserB, TwoUsers.ProjectA, t.AFieldId, Request(worker));
        var missing = await controller.CreateWorkLog(TwoUsers.UserB, "no-such-project", t.AFieldId, Request(worker));

        Assert.IsType<NotFoundResult>(foreign);
        Assert.IsType<NotFoundResult>(missing);
        Assert.Empty(await t.S.Db.FieldWorkLogs.ToListAsync());
    }

    [Fact]
    public async Task CreateWorkLog_with_another_users_id_in_the_route_returns_403()
    {
        var t = await TwoUsers.CreateAsync();
        var worker = await AddWorkerAsync(t);

        var result = await As(t, TwoUsers.UserB).CreateWorkLog(TwoUsers.UserA, TwoUsers.ProjectA, t.AFieldId, Request(worker));

        Assert.IsType<ForbidResult>(result);
        Assert.Empty(await t.S.Db.FieldWorkLogs.ToListAsync());
    }

    [Fact]
    public async Task CreateWorkLog_ignores_a_client_supplied_rate_and_keeps_the_note_as_text()
    {
        var t = await TwoUsers.CreateAsync();
        var worker = await AddWorkerAsync(t);
        const string html = "<script>alert(1)</script>";

        var result = await As(t, TwoUsers.UserA).CreateWorkLog(TwoUsers.UserA, TwoUsers.ProjectA, t.AFieldId, Request(worker, html));

        var dto = Assert.IsType<FieldWorkLogDto>(Assert.IsType<OkObjectResult>(result).Value);
        Assert.Equal(10, dto.HourlyRateAtEntry);
        Assert.Equal(html, dto.Note);
    }

    [Fact]
    public async Task CreateWorkLog_with_invalid_hours_is_a_400_message_and_writes_nothing()
    {
        var t = await TwoUsers.CreateAsync();
        var worker = await AddWorkerAsync(t);
        var request = Request(worker);
        request.HoursWorked = 25;

        var result = await As(t, TwoUsers.UserA).CreateWorkLog(TwoUsers.UserA, TwoUsers.ProjectA, t.AFieldId, request);

        Assert.IsType<BadRequestObjectResult>(result);
        Assert.Empty(await t.S.Db.FieldWorkLogs.ToListAsync());
    }
}
