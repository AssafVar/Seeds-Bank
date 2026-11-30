using System.ComponentModel.DataAnnotations;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Services;

public class FieldWorkLogServiceTests
{
    private static async Task<(Field field, Worker worker)> SeedFieldAndWorker(Data.AppDbContext db, string projectId = "p1")
    {
        var field = new Field { Name = "North plot", ProjectId = projectId, VerticesJson = "[]" };
        var worker = new Worker { Name = "Alice", HourlyRate = 15, CreatedAt = DateTime.UtcNow };
        db.Fields.Add(field);
        db.Workers.Add(worker);
        await db.SaveChangesAsync();
        return (field, worker);
    }

    [Fact]
    public async Task CreateAsync_logs_hours_at_the_worker_s_current_rate()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        var log = await service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = DateTime.UtcNow, HoursWorked = 4 });

        Assert.NotNull(log);
        Assert.Equal("Alice", log!.WorkerName);
        Assert.Equal(15, log.HourlyRateAtEntry);
        Assert.Equal(60, log.Cost);
    }

    [Fact]
    public async Task CreateAsync_returns_null_for_a_field_outside_the_given_project()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db, projectId: "p1");
        var service = new FieldWorkLogService(db);

        var log = await service.CreateAsync("different-project", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = DateTime.UtcNow, HoursWorked = 4 });

        Assert.Null(log);
    }

    [Fact]
    public async Task CreateAsync_throws_for_an_unknown_worker()
    {
        using var db = TestDbContextFactory.Create();
        var (field, _) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        await Assert.ThrowsAsync<ArgumentException>(() =>
            service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = 999, WorkDate = DateTime.UtcNow, HoursWorked = 4 }));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-2)]
    public async Task CreateAsync_throws_for_non_positive_hours(double hours)
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        await Assert.ThrowsAsync<ArgumentException>(() =>
            service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = DateTime.UtcNow, HoursWorked = hours }));
    }

    [Fact]
    public async Task GetByFieldAsync_orders_logs_by_most_recent_work_date_first()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);
        await service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = new DateTime(2026, 1, 1), HoursWorked = 2 });
        await service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = new DateTime(2026, 3, 1), HoursWorked = 3 });

        var logs = await service.GetByFieldAsync("p1", field.Id, false, 1, 20);

        Assert.Equal(2, logs.Items.Count);
        Assert.Equal(new DateTime(2026, 3, 1), logs.Items[0].WorkDate);
    }

    [Fact]
    public async Task DeleteAsync_removes_the_log_and_returns_true()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);
        var log = await service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = DateTime.UtcNow, HoursWorked = 4 });

        var success = await service.DeleteAsync("p1", field.Id, log!.Id);

        Assert.True(success);
        Assert.Empty((await service.GetByFieldAsync("p1", field.Id, false, 1, 20)).Items);
    }

    [Fact]
    public async Task DeleteAsync_returns_false_for_a_log_outside_the_given_project()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);
        var log = await service.CreateAsync("p1", field.Id, new FieldWorkLogRequest { WorkerId = worker.Id, WorkDate = DateTime.UtcNow, HoursWorked = 4 });

        var success = await service.DeleteAsync("different-project", field.Id, log!.Id);

        Assert.False(success);
    }

    private static FieldWorkLogRequest Req(Worker worker, string? note = null, double hours = 2, DateTime? date = null) =>
        new() { WorkerId = worker.Id, WorkDate = date ?? DateTime.UtcNow, HoursWorked = hours, Note = note };

    [Fact]
    public async Task CreateAsync_with_a_note_stores_and_returns_it_trimmed()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        var log = await service.CreateAsync("p1", field.Id, Req(worker, "  Weeded the east rows  "));

        Assert.Equal("Weeded the east rows", log!.Note);
        Assert.Equal("North plot", log.FieldName);
        Assert.Equal("Weeded the east rows", db.FieldWorkLogs.Single().Note);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   \t ")]
    public async Task CreateAsync_stores_a_blank_note_as_null(string? note)
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        var log = await service.CreateAsync("p1", field.Id, Req(worker, note));

        Assert.Null(log!.Note);
        Assert.Null(db.FieldWorkLogs.Single().Note);
    }

    [Fact]
    public async Task CreateAsync_accepts_a_note_of_exactly_500_characters_and_rejects_501()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        var ok = await service.CreateAsync("p1", field.Id, Req(worker, new string('a', 500)));
        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateAsync("p1", field.Id, Req(worker, new string('a', 501))));

        Assert.Equal(500, ok!.Note!.Length);
        Assert.Single(db.FieldWorkLogs);
    }

    [Fact]
    public async Task CreateAsync_trims_before_measuring_the_note()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        var log = await service.CreateAsync("p1", field.Id, Req(worker, "  " + new string('a', 500) + "  "));

        Assert.Equal(500, log!.Note!.Length);
    }

    [Fact]
    public async Task CreateAsync_stores_html_in_a_note_verbatim()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);
        const string html = "<img src=x onerror=alert(1)><script>alert(2)</script> & <b>bold</b>";

        var log = await service.CreateAsync("p1", field.Id, Req(worker, html));

        Assert.Equal(html, log!.Note);
        Assert.Equal(html, db.FieldWorkLogs.Single().Note);
    }

    [Theory]
    [InlineData(24.01)]
    [InlineData(25)]
    [InlineData(1e308)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(double.NegativeInfinity)]
    public async Task CreateAsync_rejects_hours_above_24_and_non_finite_hours(double hours)
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateAsync("p1", field.Id, Req(worker, hours: hours)));
        Assert.Empty(db.FieldWorkLogs);
    }

    [Theory]
    [InlineData(0.01)]
    [InlineData(24)]
    public async Task CreateAsync_accepts_the_hour_limits(double hours)
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        Assert.NotNull(await service.CreateAsync("p1", field.Id, Req(worker, hours: hours)));
    }

    [Fact]
    public async Task CreateAsync_rejects_a_work_date_before_2000_or_more_than_a_year_ahead()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);

        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateAsync("p1", field.Id, Req(worker, date: new DateTime(1999, 12, 31))));
        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateAsync("p1", field.Id, Req(worker, date: new DateTime(1, 1, 1))));
        await Assert.ThrowsAsync<ArgumentException>(() => service.CreateAsync("p1", field.Id, Req(worker, date: DateTime.UtcNow.Date.AddYears(1).AddDays(1))));
        Assert.NotNull(await service.CreateAsync("p1", field.Id, Req(worker, date: new DateTime(2000, 1, 1))));
        Assert.NotNull(await service.CreateAsync("p1", field.Id, Req(worker, date: DateTime.UtcNow.Date.AddYears(1))));
        Assert.Equal(2, db.FieldWorkLogs.Count());
    }

    [Fact]
    public void The_request_validation_rejects_a_501_character_note_and_hours_outside_0_01_to_24()
    {
        static bool Valid(FieldWorkLogRequest r) => Validator.TryValidateObject(r, new ValidationContext(r), new List<ValidationResult>(), true);

        Assert.True(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = 4, Note = new string('a', 500) }));
        Assert.False(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = 4, Note = new string('a', 501) }));
        Assert.False(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = 24.5 }));
        Assert.False(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = 0 }));
        Assert.False(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = double.NaN }));
        Assert.True(Valid(new FieldWorkLogRequest { WorkerId = 1, HoursWorked = 24 }));
    }

    // A container with two sub-fields, plus a sibling container with one, all in p1, and a field in p2.
    private sealed record Tree(Field Parent, Field SubA, Field SubB, Field Sibling, Field SiblingSub, Field Foreign, Worker Worker);

    private static async Task<Tree> SeedTree(Data.AppDbContext db)
    {
        Field F(string name, string project, Field? parent = null) =>
            new() { Name = name, ProjectId = project, VerticesJson = "[]", ParentFieldId = parent?.Id, CreatedAt = DateTime.UtcNow };
        var parent = F("Parent", "p1");
        var sibling = F("Sibling", "p1");
        var foreign = F("Foreign", "p2");
        var worker = new Worker { Name = "Alice", HourlyRate = 10, CreatedAt = DateTime.UtcNow };
        db.Fields.AddRange(parent, sibling, foreign);
        db.Workers.Add(worker);
        await db.SaveChangesAsync();
        var subA = F("A", "p1", parent);
        var subB = F("B", "p1", parent);
        var siblingSub = F("S", "p1", sibling);
        db.Fields.AddRange(subA, subB, siblingSub);
        await db.SaveChangesAsync();
        return new Tree(parent, subA, subB, sibling, siblingSub, foreign, worker);
    }

    private static async Task Log(Data.AppDbContext db, Field field, Worker worker, DateTime date, double hours, double rate = 10, DateTime? createdAt = null)
    {
        db.FieldWorkLogs.Add(new FieldWorkLog
        {
            FieldId = field.Id, WorkerId = worker.Id, WorkDate = date, HoursWorked = hours, HourlyRateAtEntry = rate,
            CreatedAt = createdAt ?? DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task GetByFieldAsync_without_sub_fields_returns_only_the_field_s_own_logs()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        await Log(db, t.Parent, t.Worker, new DateTime(2026, 5, 1), 1);
        await Log(db, t.SubA, t.Worker, new DateTime(2026, 5, 2), 2);

        var page = await new FieldWorkLogService(db).GetByFieldAsync("p1", t.Parent.Id, false, 1, 20);

        Assert.Equal(t.Parent.Id, Assert.Single(page.Items).FieldId);
        Assert.Equal(1, page.TotalHours);
    }

    [Fact]
    public async Task GetByFieldAsync_with_sub_fields_returns_this_fields_children_only()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        await Log(db, t.Parent, t.Worker, new DateTime(2026, 5, 1), 1);
        await Log(db, t.SubA, t.Worker, new DateTime(2026, 5, 2), 2);
        await Log(db, t.SubB, t.Worker, new DateTime(2026, 5, 3), 3);
        await Log(db, t.SiblingSub, t.Worker, new DateTime(2026, 5, 4), 4);
        await Log(db, t.Sibling, t.Worker, new DateTime(2026, 5, 5), 5);
        await Log(db, t.Foreign, t.Worker, new DateTime(2026, 5, 6), 6);

        var page = await new FieldWorkLogService(db).GetByFieldAsync("p1", t.Parent.Id, true, 1, 20);

        Assert.Equal(new[] { t.SubB.Id, t.SubA.Id, t.Parent.Id }, page.Items.Select(i => i.FieldId));
        Assert.Equal(new[] { "B", "A", "Parent" }, page.Items.Select(i => i.FieldName));
        Assert.Equal(6, page.TotalHours);
        Assert.Equal(3, page.TotalCount);
    }

    [Fact]
    public async Task GetByFieldAsync_never_includes_a_sub_field_of_another_project_even_with_a_crafted_parent_id()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        var crafted = new Field { Name = "Crafted", ProjectId = "p2", VerticesJson = "[]", ParentFieldId = t.Parent.Id, CreatedAt = DateTime.UtcNow };
        db.Fields.Add(crafted);
        await db.SaveChangesAsync();
        await Log(db, crafted, t.Worker, new DateTime(2026, 5, 1), 9);
        await Log(db, t.SubA, t.Worker, new DateTime(2026, 5, 2), 2);
        var service = new FieldWorkLogService(db);

        var page = await service.GetByFieldAsync("p1", t.Parent.Id, true, 1, 20);
        var asOtherProject = await service.GetByFieldAsync("p2", t.Parent.Id, true, 1, 20);

        Assert.Equal(t.SubA.Id, Assert.Single(page.Items).FieldId);
        Assert.Empty(asOtherProject.Items);
        Assert.Equal(0, asOtherProject.TotalHours);
    }

    [Fact]
    public async Task GetByFieldAsync_totals_cover_all_pages_and_use_the_rate_at_entry()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        for (var i = 0; i < 5; i++) await Log(db, t.Parent, t.Worker, new DateTime(2026, 5, 1 + i), 2, rate: 10 + i);
        var service = new FieldWorkLogService(db);

        var page2 = await service.GetByFieldAsync("p1", t.Parent.Id, false, 2, 2);

        Assert.Equal(2, page2.Items.Count);
        Assert.Equal(5, page2.TotalCount);
        Assert.Equal(3, page2.TotalPages);
        Assert.Equal(2, page2.Page);
        Assert.Equal(10, page2.TotalHours);
        Assert.Equal(2 * (10 + 11 + 12 + 13 + 14), page2.TotalCost);
        Assert.Equal(new DateTime(2026, 5, 3), page2.Items[0].WorkDate);
    }

    [Theory]
    [InlineData(0, 0, 1, 1)]
    [InlineData(-5, -1, 1, 1)]
    [InlineData(1, 1000, 1, 50)]
    [InlineData(int.MaxValue, 50, 10000, 50)]
    public async Task GetByFieldAsync_clamps_page_and_pageSize(int page, int pageSize, int expectedPage, int expectedPageSize)
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        await Log(db, t.Parent, t.Worker, new DateTime(2026, 5, 1), 1);

        var result = await new FieldWorkLogService(db).GetByFieldAsync("p1", t.Parent.Id, false, page, pageSize);

        Assert.Equal(expectedPage, result.Page);
        Assert.Equal(expectedPageSize, result.PageSize);
    }

    [Fact]
    public async Task GetByFieldAsync_orders_equal_dates_by_created_then_id_so_paging_is_stable()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        var same = new DateTime(2026, 5, 1);
        var created = new DateTime(2026, 5, 2, 10, 0, 0);
        await Log(db, t.Parent, t.Worker, same, 1, createdAt: created);
        await Log(db, t.Parent, t.Worker, same, 2, createdAt: created);
        await Log(db, t.Parent, t.Worker, same, 3, createdAt: created.AddMinutes(1));
        var service = new FieldWorkLogService(db);

        var all = (await service.GetByFieldAsync("p1", t.Parent.Id, false, 1, 50)).Items;
        var paged = (await service.GetByFieldAsync("p1", t.Parent.Id, false, 1, 2)).Items
            .Concat((await service.GetByFieldAsync("p1", t.Parent.Id, false, 2, 2)).Items);

        Assert.Equal(new[] { 3.0, 2.0, 1.0 }, all.Select(l => l.HoursWorked));
        Assert.Equal(all.Select(l => l.Id), paged.Select(l => l.Id));
    }

    [Fact]
    public async Task GetByFieldAsync_gives_an_empty_page_for_an_unknown_or_foreign_field()
    {
        using var db = TestDbContextFactory.Create();
        var t = await SeedTree(db);
        await Log(db, t.Foreign, t.Worker, new DateTime(2026, 5, 1), 4);
        var service = new FieldWorkLogService(db);

        var unknown = await service.GetByFieldAsync("p1", 99999, true, 1, 20);
        var foreign = await service.GetByFieldAsync("p1", t.Foreign.Id, true, 1, 20);

        foreach (var page in new[] { unknown, foreign })
        {
            Assert.Empty(page.Items);
            Assert.Equal(0, page.TotalCount);
            Assert.Equal(0, page.TotalHours);
            Assert.Equal(0, page.TotalCost);
        }
    }

    [Fact]
    public async Task GetByFieldAsync_returns_the_note()
    {
        using var db = TestDbContextFactory.Create();
        var (field, worker) = await SeedFieldAndWorker(db);
        var service = new FieldWorkLogService(db);
        await service.CreateAsync("p1", field.Id, Req(worker, "Sprayed"));

        var page = await service.GetByFieldAsync("p1", field.Id, false, 1, 20);

        Assert.Equal("Sprayed", page.Items[0].Note);
        Assert.Equal("North plot", page.Items[0].FieldName);
    }
}
