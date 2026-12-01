using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

public class ObservationServiceTests
{
    private sealed class FixedTime : TimeProvider
    {
        private readonly DateTimeOffset _now;
        public FixedTime(DateTimeOffset now) => _now = now;
        public override DateTimeOffset GetUtcNow() => _now;
    }

    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public PlantDto Plant = null!;
        public TraitDto Weight = null!;      // number 0..100 g
        public TraitDto Vigour = null!;      // scale
        public TraitDto Colour = null!;      // category
        public TraitDto Resistant = null!;   // boolean
        public TraitDto Remarks = null!;     // text
        public ObservationService Obs = null!;
    }

    private static async Task<World> NewWorldAsync(DateTimeOffset? now = null)
    {
        var s = TestServices.Create();
        var w = new World { S = s, P = await s.ProjectAsync() };
        w.Plant = await s.FounderAsync(w.P);
        w.Weight = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g", Min = 0, Max = 100 });
        w.Vigour = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Vigour", Type = "scale", Options = new() { "Low", "Medium", "High" } });
        w.Colour = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Yellow" } });
        w.Resistant = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Resistant", Type = "boolean" });
        w.Remarks = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Remarks", Type = "text" });
        w.Obs = now is null ? s.Observations : new ObservationService(s.Db, new FixedTime(now.Value));
        return w;
    }

    private static CreateObservationsRequest Req(params ObservationInput[] items) => new() { Items = items.ToList() };

    private static ObservationInput WithValue(int traitId, string json) => new() { TraitId = traitId, Value = Obs.J(json) };

    // ---- create: success ----

    [Fact]
    public async Task Create_stores_one_value_of_each_type_and_returns_them()
    {
        var w = await NewWorldAsync();

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(
            Obs.Number(w.Weight.Id, 12.5m),
            Obs.Option(w.Vigour.Id, w.Vigour.Options[2].Id),
            Obs.Option(w.Colour.Id, w.Colour.Options[0].Id),
            Obs.Bool(w.Resistant.Id, true),
            Obs.Text(w.Remarks.Id, "  sweet  ")));

        Assert.NotNull(result);
        Assert.Equal(5, result!.Count);
        Assert.Equal(12.5m, result[0].Value);
        Assert.Equal(("High", null), (result[1].OptionLabel, result[1].Value));
        Assert.Equal("Red", result[2].OptionLabel);
        Assert.Equal(true, result[3].Value);
        Assert.Equal("sweet", result[4].Value);
        Assert.All(result, o =>
        {
            Assert.Equal("typed", o.Source);
            Assert.True(o.Confirmed);
            Assert.Equal(w.Plant.PlantId, o.PlantId);
            Assert.True(o.Id > 0);
        });
        Assert.Equal(5, await w.S.Db.PlantObservations.CountAsync(o => o.ProjectId == w.P && o.PlantId == w.Plant.PlantId));
    }

    [Fact]
    public async Task Create_ignores_extra_json_fields_and_never_lets_the_request_set_confirmed_or_ids()
    {
        var w = await NewWorldAsync();
        var json = $$"""{"items":[{"traitId":{{w.Weight.Id}},"value":5,"confirmed":false,"plantId":"other","projectId":"other","id":7,"createdAt":"2001-01-01T00:00:00Z"}]}""";
        var request = System.Text.Json.JsonSerializer.Deserialize<CreateObservationsRequest>(json, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, request);

        var row = await w.S.Db.PlantObservations.SingleAsync();
        Assert.True(row.Confirmed);
        Assert.Equal((w.P, w.Plant.PlantId), (row.ProjectId, row.PlantId));
        Assert.NotEqual(7, row.Id);
        Assert.True(row.CreatedAt > new DateTime(2020, 1, 1));
        Assert.Equal(row.Id, result![0].Id);
    }

    [Fact]
    public async Task Create_moves_the_projects_last_update()
    {
        var w = await NewWorldAsync();
        var before = (await w.S.Db.Projects.AsNoTracking().SingleAsync()).LastUpdate;
        await Task.Delay(5);

        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1)));

        Assert.True((await w.S.Db.Projects.AsNoTracking().SingleAsync()).LastUpdate > before);
    }

    // ---- create: value rules ----

    [Theory]
    [InlineData("\"5\"")]
    [InlineData("true")]
    [InlineData("{}")]
    [InlineData("[5]")]
    [InlineData("null")]
    public async Task Number_rejects_anything_but_a_json_number(string json)
    {
        var w = await NewWorldAsync();

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Weight.Id, json))), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("items[0].value", ex.Field);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Theory]
    [InlineData("1e999")]
    [InlineData("1000000000000")]
    [InlineData("999999999999.9999996")]
    [InlineData("-1")]
    [InlineData("100.000001")]
    public async Task Number_outside_the_column_or_the_traits_range_is_out_of_range(string json)
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Weight.Id, json))), PedigreeCodes.OutOfRange, 400);
    }

    [Theory]
    [InlineData("0", 0)]
    [InlineData("100", 100)]
    [InlineData("12.3456789", 12.345679)]
    [InlineData("1.50", 1.5)]
    [InlineData("1e1", 10)]
    public async Task Number_inside_the_range_is_stored_at_six_decimals(string json, double expected)
    {
        var w = await NewWorldAsync();

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Weight.Id, json)));

        Assert.Equal((decimal)expected, result![0].Value);
    }

    [Fact]
    public async Task Number_with_no_range_accepts_negatives_up_to_the_column_limit()
    {
        var w = await NewWorldAsync();
        var free = await w.S.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Free", Type = "number" });

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(free.Id, "-999999999999.999999")));

        Assert.Equal(-999999999999.999999m, result![0].Value);
    }

    [Theory]
    [InlineData("\"true\"")]
    [InlineData("1")]
    [InlineData("0")]
    [InlineData("null")]
    [InlineData("[]")]
    public async Task Boolean_accepts_only_true_or_false(string json)
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Resistant.Id, json))), PedigreeCodes.InvalidInput, 400);
        var ok = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Resistant.Id, "false")));
        Assert.Equal(false, ok![0].Value);
    }

    [Theory]
    [InlineData("5")]
    [InlineData("true")]
    [InlineData("\"\"")]
    [InlineData("\"   \"")]
    [InlineData("\"bell\\u0007\"")]
    [InlineData("\"zero\\u200Bwidth\"")]
    [InlineData("\"line\\nbreak\"")]
    [InlineData("{}")]
    public async Task Text_rejects_non_strings_blank_and_control_characters(string json)
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Remarks.Id, json))), PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task Text_is_limited_to_500_characters()
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Text(w.Remarks.Id, new string('a', 501)))), PedigreeCodes.InvalidInput, 400);
        var ok = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Text(w.Remarks.Id, new string('a', 500))));
        Assert.Equal(500, ((string)ok![0].Value!).Length);
    }

    [Fact]
    public async Task Option_values_need_an_option_of_the_same_trait()
    {
        var w = await NewWorldAsync();

        var foreign = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            Req(Obs.Option(w.Vigour.Id, w.Colour.Options[0].Id))), PedigreeCodes.InvalidOption, 400);
        Assert.Equal("items[0].optionId", foreign.Field);
        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Option(w.Vigour.Id, 987654))), PedigreeCodes.InvalidOption, 400);
        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(new ObservationInput { TraitId = w.Vigour.Id })), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(WithValue(w.Vigour.Id, "\"High\""))), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            Req(new ObservationInput { TraitId = w.Colour.Id, OptionId = w.Colour.Options[0].Id, Value = Obs.J("\"Red\"") })), PedigreeCodes.InvalidInput, 400);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task An_option_id_on_a_trait_without_options_is_rejected()
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            Req(new ObservationInput { TraitId = w.Weight.Id, Value = Obs.J("5"), OptionId = w.Colour.Options[0].Id })), PedigreeCodes.InvalidInput, 400);
    }

    // ---- create: whole request ----

    [Fact]
    public async Task Create_is_all_or_nothing_and_names_the_failing_item()
    {
        var w = await NewWorldAsync();

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            Req(Obs.Number(w.Weight.Id, 5), Obs.Number(w.Weight.Id, 6), WithValue(w.Weight.Id, "500"))), PedigreeCodes.OutOfRange, 400);

        Assert.Equal("items[2].value", ex.Field);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Theory]
    [InlineData(0)]
    [InlineData(51)]
    public async Task Create_takes_1_to_50_items_and_checks_before_touching_the_database(int count)
    {
        var w = await NewWorldAsync();
        var items = Enumerable.Range(0, count).Select(_ => Obs.Number(w.Weight.Id, 1)).ToArray();

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(items)), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("items", ex.Field);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task Create_accepts_exactly_50_items()
    {
        var w = await NewWorldAsync();

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Enumerable.Range(0, 50).Select(i => Obs.Number(w.Weight.Id, i)).ToArray()));

        Assert.Equal(50, result!.Count);
    }

    [Fact]
    public async Task Create_for_an_unknown_plant_or_trait_is_null_and_writes_nothing()
    {
        var w = await NewWorldAsync();
        await w.S.ProjectAsync("u2", "p2");
        var theirTrait = await w.S.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Theirs", Type = "text" });
        var theirPlant = await w.S.FounderAsync("p2");

        Assert.Null(await w.Obs.CreateAsync(w.P, "no-such-plant", Req(Obs.Number(w.Weight.Id, 1))));
        Assert.Null(await w.Obs.CreateAsync(w.P, theirPlant.PlantId, Req(Obs.Number(w.Weight.Id, 1))));
        // One good item and one foreign trait: the whole request is a 404.
        Assert.Null(await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1), Obs.Text(theirTrait.Id, "x"))));
        Assert.Null(await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(777777, 1))));
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task Create_for_an_archived_trait_is_409_and_nothing_is_written()
    {
        var w = await NewWorldAsync();
        await w.S.Traits.UpdateAsync(w.P, w.Remarks.Id, new UpdateTraitRequest { Name = "Remarks", Archived = true });

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            Req(Obs.Number(w.Weight.Id, 1), Obs.Text(w.Remarks.Id, "x"))), PedigreeCodes.TraitArchived, 409);

        Assert.Equal("items[1].traitId", ex.Field);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task Create_with_a_null_item_is_a_400_not_a_crash()
    {
        var w = await NewWorldAsync();

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId,
            new CreateObservationsRequest { Items = new() { Obs.Number(w.Weight.Id, 1), null! } }), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("items", ex.Field);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task The_injected_clock_sets_both_the_default_date_and_created_at()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2030, 3, 4, 5, 6, 7, TimeSpan.Zero));

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1)));

        Assert.Equal((new DateOnly(2030, 3, 4), new DateTime(2030, 3, 4, 5, 6, 7)), (result![0].ObservedOn, result[0].CreatedAt));
    }

    // ---- dates, sources, notes ----

    [Fact]
    public async Task Date_defaults_to_utc_today_and_allows_one_day_ahead()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 15, 23, 30, 0, TimeSpan.Zero));

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(
            Obs.Number(w.Weight.Id, 1),
            Obs.Number(w.Weight.Id, 2, "2026-06-16"),
            Obs.Number(w.Weight.Id, 3, "2020-01-01")));

        Assert.Equal(new[] { new DateOnly(2026, 6, 15), new DateOnly(2026, 6, 16), new DateOnly(2020, 1, 1) }, result!.Select(o => o.ObservedOn));
    }

    [Fact]
    public async Task Date_more_than_one_day_ahead_is_a_future_date_error()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 15, 0, 0, 1, TimeSpan.Zero));

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1, "2026-06-17"))), PedigreeCodes.FutureDate, 400);

        Assert.Equal("items[0].observedOn", ex.Field);
    }

    [Fact]
    public async Task Date_before_1900_is_rejected()
    {
        var w = await NewWorldAsync();

        await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1, "1899-12-31"))), PedigreeCodes.InvalidInput, 400);
    }

    [Theory]
    [InlineData("ai_suggested")]
    [InlineData("AI_SUGGESTED")]
    [InlineData("imported")]
    [InlineData("typed ")]
    public async Task Source_other_than_typed_or_measured_is_refused(string source)
    {
        var w = await NewWorldAsync();
        var input = Obs.Number(w.Weight.Id, 1);
        input.Source = source;

        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(input)), PedigreeCodes.InvalidSource, 400);

        Assert.Equal("items[0].source", ex.Field);
    }

    [Fact]
    public async Task Source_measured_is_kept_and_blank_means_typed()
    {
        var w = await NewWorldAsync();
        var measured = Obs.Number(w.Weight.Id, 1);
        measured.Source = "measured";
        var blank = Obs.Number(w.Weight.Id, 2);
        blank.Source = "  ";

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(measured, blank, Obs.Number(w.Weight.Id, 3)));

        Assert.Equal(new[] { "measured", "typed", "typed" }, result!.Select(o => o.Source));
    }

    [Fact]
    public async Task Note_is_trimmed_blank_becomes_null_and_control_characters_are_refused()
    {
        var w = await NewWorldAsync();
        var noted = Obs.Number(w.Weight.Id, 1);
        noted.Note = "  from the south row ";
        var blank = Obs.Number(w.Weight.Id, 2);
        blank.Note = "   ";

        var result = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(noted, blank));
        Assert.Equal(new[] { "from the south row", null }, result!.Select(o => o.Note));

        var bad = Obs.Number(w.Weight.Id, 3);
        bad.Note = "bell\u0007";
        var ex = await TestServices.Rejects(() => w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(bad)), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[0].note", ex.Field);
    }

    // ---- history ----

    private static async Task<(World W, List<ObservationDto> Rows)> WithHistoryAsync()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 20, 12, 0, 0, TimeSpan.Zero));
        var first = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1, "2026-06-10"), Obs.Number(w.Weight.Id, 2, "2026-06-12")));
        var second = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 3, "2026-06-12"), Obs.Text(w.Remarks.Id, "late", "2026-06-01")));
        return (w, first!.Concat(second!).ToList());
    }

    [Fact]
    public async Task History_is_newest_first_by_day_then_entry_then_id()
    {
        var (w, rows) = await WithHistoryAsync();

        var page = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, null, 1, 25);

        Assert.Equal(4, page!.TotalCount);
        // 06-12 twice (the later entry first), then 06-10, then 06-01.
        Assert.Equal(new[] { rows[2].Id, rows[1].Id, rows[0].Id, rows[3].Id }, page.Items.Select(o => o.Id));
    }

    [Fact]
    public async Task History_filters_by_trait_pages_and_clamps()
    {
        var (w, _) = await WithHistoryAsync();

        var weights = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, w.Weight.Id, 1, 2);
        Assert.Equal((3, 2, 2, 2), (weights!.TotalCount, weights.Items.Count, weights.PageSize, weights.TotalPages));
        var second = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, w.Weight.Id, 2, 2);
        Assert.Single(second!.Items);

        var clamped = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, null, 0, 100000);
        Assert.Equal((1, 100), (clamped!.Page, clamped.PageSize));
        var tiny = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, null, 1, -5);
        Assert.Equal(1, tiny!.PageSize);
    }

    [Fact]
    public async Task History_of_an_unknown_plant_or_trait_is_null_and_other_plants_rows_stay_out()
    {
        var (w, _) = await WithHistoryAsync();
        var other = await w.S.FounderAsync(w.P);
        await w.Obs.CreateAsync(w.P, other.PlantId, Req(Obs.Number(w.Weight.Id, 50)));
        await w.S.ProjectAsync("u2", "p2");
        var theirTrait = await w.S.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Theirs", Type = "text" });

        Assert.Null(await w.Obs.GetObservationsAsync(w.P, "no-such-plant", null, 1, 25));
        Assert.Null(await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, theirTrait.Id, 1, 25));
        Assert.Null(await w.Obs.GetObservationsAsync("p2", w.Plant.PlantId, null, 1, 25));
        Assert.Equal(4, (await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, null, 1, 25))!.TotalCount);
        Assert.Equal(1, (await w.Obs.GetObservationsAsync(w.P, other.PlantId, null, 1, 25))!.TotalCount);
    }

    [Fact]
    public async Task History_shows_option_labels()
    {
        var w = await NewWorldAsync();
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Option(w.Colour.Id, w.Colour.Options[1].Id)));

        var page = await w.Obs.GetObservationsAsync(w.P, w.Plant.PlantId, null, 1, 25);

        Assert.Equal(("Yellow", w.Colour.Options[1].Id, null), (page!.Items[0].OptionLabel, page.Items[0].OptionId, page.Items[0].Value));
    }

    // ---- update ----

    [Fact]
    public async Task Update_replaces_the_value_date_note_and_source()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 20, 12, 0, 0, TimeSpan.Zero));
        var created = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5, "2026-06-01"))))![0];

        var updated = await w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id, new UpdateObservationRequest
        {
            Value = Obs.J("7.5"), ObservedOn = new DateOnly(2026, 6, 2), Note = "re-weighed", Source = "measured",
        });

        Assert.Equal((7.5m, new DateOnly(2026, 6, 2), "re-weighed", "measured", created.Id), (updated!.Value, updated.ObservedOn, updated.Note, updated.Source, updated.Id));
        var row = await w.S.Db.PlantObservations.SingleAsync();
        Assert.Equal(7.5m, row.NumericValue);
        Assert.True(row.Confirmed);

        var kept = await w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id, new UpdateObservationRequest { Value = Obs.J("8") });
        Assert.Equal((new DateOnly(2026, 6, 2), "measured", null), (kept!.ObservedOn, kept.Source, kept.Note));
    }

    [Fact]
    public async Task Update_can_pick_another_option_and_validates_like_create()
    {
        var w = await NewWorldAsync();
        var created = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Option(w.Colour.Id, w.Colour.Options[0].Id))))![0];

        var updated = await w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id, new UpdateObservationRequest { OptionId = w.Colour.Options[1].Id });
        Assert.Equal("Yellow", updated!.OptionLabel);

        var foreign = await TestServices.Rejects(() => w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id,
            new UpdateObservationRequest { OptionId = w.Vigour.Options[0].Id }), PedigreeCodes.InvalidOption, 400);
        Assert.Equal("optionId", foreign.Field);
        await TestServices.Rejects(() => w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id, new UpdateObservationRequest { Value = Obs.J("\"x\"") }), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(w.Colour.Options[1].Id, (await w.S.Db.PlantObservations.SingleAsync()).OptionId);
    }

    [Fact]
    public async Task Update_refuses_ai_suggested_future_dates_and_archived_traits()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 20, 12, 0, 0, TimeSpan.Zero));
        var created = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5))))![0];

        await TestServices.Rejects(() => w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id,
            new UpdateObservationRequest { Value = Obs.J("6"), Source = "ai_suggested" }), PedigreeCodes.InvalidSource, 400);
        await TestServices.Rejects(() => w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id,
            new UpdateObservationRequest { Value = Obs.J("6"), ObservedOn = new DateOnly(2026, 6, 25) }), PedigreeCodes.FutureDate, 400);
        await w.S.Traits.UpdateAsync(w.P, w.Weight.Id, new UpdateTraitRequest { Name = "Weight", Unit = "g", Min = 0, Max = 100, Archived = true });
        await TestServices.Rejects(() => w.Obs.UpdateAsync(w.P, w.Plant.PlantId, created.Id,
            new UpdateObservationRequest { Value = Obs.J("6") }), PedigreeCodes.TraitArchived, 409);
        Assert.Equal(5m, (await w.S.Db.PlantObservations.SingleAsync()).NumericValue);
    }

    [Fact]
    public async Task Update_and_delete_find_only_this_plants_observations_in_this_project()
    {
        var w = await NewWorldAsync();
        var other = await w.S.FounderAsync(w.P);
        var mine = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5))))![0];
        var theirs = (await w.Obs.CreateAsync(w.P, other.PlantId, Req(Obs.Number(w.Weight.Id, 9))))![0];
        await w.S.ProjectAsync("u2", "p2");

        Assert.Null(await w.Obs.UpdateAsync(w.P, w.Plant.PlantId, theirs.Id, new UpdateObservationRequest { Value = Obs.J("1") }));
        Assert.Null(await w.Obs.UpdateAsync("p2", w.Plant.PlantId, mine.Id, new UpdateObservationRequest { Value = Obs.J("1") }));
        Assert.Null(await w.Obs.UpdateAsync(w.P, w.Plant.PlantId, 424242, new UpdateObservationRequest { Value = Obs.J("1") }));
        Assert.False(await w.Obs.DeleteAsync(w.P, w.Plant.PlantId, theirs.Id));
        Assert.False(await w.Obs.DeleteAsync("p2", w.Plant.PlantId, mine.Id));

        var rows = await w.S.Db.PlantObservations.OrderBy(o => o.Id).ToListAsync();
        Assert.Equal(new[] { 5m, 9m }, rows.Select(r => r.NumericValue!.Value));
    }

    [Fact]
    public async Task Delete_removes_the_observation_and_the_next_delete_is_not_found()
    {
        var w = await NewWorldAsync();
        var created = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5), Obs.Number(w.Weight.Id, 6))))!;

        Assert.True(await w.Obs.DeleteAsync(w.P, w.Plant.PlantId, created[0].Id));
        Assert.False(await w.Obs.DeleteAsync(w.P, w.Plant.PlantId, created[0].Id));
        Assert.Equal(new[] { created[1].Id }, await w.S.Db.PlantObservations.Select(o => o.Id).ToListAsync());
    }

    // ---- latest values on the plant ----

    [Fact]
    public async Task Plant_carries_the_latest_value_per_trait_ties_broken_by_entry_then_id()
    {
        var w = await NewWorldAsync(new DateTimeOffset(2026, 6, 20, 12, 0, 0, TimeSpan.Zero));
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1, "2026-06-12"), Obs.Number(w.Weight.Id, 2, "2026-06-12")));
        await Task.Delay(5);
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 3, "2026-06-10")));    // older day, later entry
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Option(w.Colour.Id, w.Colour.Options[1].Id), Obs.Bool(w.Resistant.Id, false)));

        var plant = await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId);

        var weight = plant!.Traits.Single(t => t.TraitId == w.Weight.Id);
        Assert.Equal((2m, new DateOnly(2026, 6, 12)), (weight.Value, weight.ObservedOn));
        var colour = plant.Traits.Single(t => t.TraitId == w.Colour.Id);
        Assert.Equal(("Yellow", null), (colour.OptionLabel, colour.Value));
        Assert.Equal(false, plant.Traits.Single(t => t.TraitId == w.Resistant.Id).Value);
        Assert.Equal(new[] { w.Weight.Id, w.Colour.Id, w.Resistant.Id }, plant.Traits.Select(t => t.TraitId));
        Assert.All(plant.Traits, t => Assert.True(t.Confirmed));
    }

    [Fact]
    public async Task Same_day_same_entry_time_goes_to_the_highest_id()
    {
        var w = await NewWorldAsync();
        var rows = (await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 10, "2026-01-01"), Obs.Number(w.Weight.Id, 20, "2026-01-01"))))!;
        Assert.Equal(rows[0].CreatedAt, rows[1].CreatedAt);

        var plant = await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId);

        Assert.Equal(20m, plant!.Traits.Single().Value);
        Assert.Equal(rows[1].Id, plant.Traits.Single().ObservationId);
    }

    [Fact]
    public async Task Plant_list_skips_archived_traits_and_traits_without_observations_and_new_children_start_empty()
    {
        var w = await NewWorldAsync();
        var other = await w.S.FounderAsync(w.P);
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1), Obs.Text(w.Remarks.Id, "x")));
        await w.S.Traits.UpdateAsync(w.P, w.Remarks.Id, new UpdateTraitRequest { Name = "Remarks", Archived = true });

        var list = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery());
        var mine = list.Items.Single(p => p.PlantId == w.Plant.PlantId);
        Assert.Equal(new[] { w.Weight.Id }, mine.Traits.Select(t => t.TraitId));
        Assert.Empty(list.Items.Single(p => p.PlantId == other.PlantId).Traits);

        var cross = await w.S.CrossAsync(w.P, w.Plant, other, "Roma", count: 2);
        Assert.All(cross.Plants, c => Assert.Empty(c.Traits));
        var self = await w.S.Plants.UpdateTraitsAsync(w.P, w.Plant.PlantId, new UpdatePlantRequest { Version = mine.Version, FruitColor = "red" });
        Assert.Equal(new[] { w.Weight.Id }, self!.Traits.Select(t => t.TraitId));

        // Un-archiving brings it back.
        await w.S.Traits.UpdateAsync(w.P, w.Remarks.Id, new UpdateTraitRequest { Name = "Remarks", Archived = false });
        Assert.Equal(2, (await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId))!.Traits.Count);
    }

    [Fact]
    public async Task Plant_list_never_shows_another_projects_traits()
    {
        var w = await NewWorldAsync();
        await w.S.ProjectAsync("u2", "p2");
        var theirPlant = await w.S.FounderAsync("p2");
        var theirTrait = await w.S.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Theirs", Type = "text" });
        await w.Obs.CreateAsync("p2", theirPlant.PlantId, Req(Obs.Text(theirTrait.Id, "secret")));
        await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 1)));

        var mine = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery());

        Assert.DoesNotContain(mine.Items.SelectMany(p => p.Traits), t => t.TraitId == theirTrait.Id);
        Assert.Single((await w.S.Plants.GetPlantAsync("p2", theirPlant.PlantId))!.Traits);
    }

    [Fact]
    public async Task Legacy_plant_writes_still_use_only_the_old_columns()
    {
        var w = await NewWorldAsync();
        var created = await w.S.Plants.CreateAsync(w.P, new CreatePlantsRequest { FruitColor = "red", SeedWeight = "3" });
        var plant = created.Plants[0];
        await w.S.Plants.UpdateTraitsAsync(w.P, plant.PlantId, new UpdatePlantRequest { Version = plant.Version, FruitWeight = "12" });

        var row = await w.S.Db.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == plant.PlantId);
        Assert.Equal(("red", "12", "3"), (row.FruitColor, row.FruitWeight, row.SeedWeight));
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
        Assert.Equal(5, await w.S.Db.TraitDefinitions.CountAsync());
    }
}
