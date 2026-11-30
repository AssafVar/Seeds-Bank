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

        var logs = await service.GetByFieldAsync("p1", field.Id);

        Assert.Equal(2, logs.Count);
        Assert.Equal(new DateTime(2026, 3, 1), logs[0].WorkDate);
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
        Assert.Empty(await service.GetByFieldAsync("p1", field.Id));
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
}
