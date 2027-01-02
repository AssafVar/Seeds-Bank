using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Tests.Services;

// Step 9, S5: the AI groups of a population. Values come from the newest confirmed observation, else the newest
// unconfirmed AI suggestion; a plant missing any chosen trait is in the unsure group.
public class GroupServiceTests
{
    private static readonly DateOnly Old = new(2026, 6, 1);
    private static readonly DateOnly Newer = new(2026, 7, 1);

    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public List<PlantDto> Plants = null!;
        public int Pop;
        public TraitDefinition Colour = null!;   // category Red / Yellow, AI
        public TraitDefinition Ripe = null!;     // boolean, AI
        public TraitDefinition Leaf = null!;     // scale Low / High, AI, less reliable
    }

    private static async Task<World> NewAsync(int plants = 6)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: plants);
        var w = new World { S = s, P = p, Plants = f1.Plants.ToList(), Pop = f1.Plants[0].PopulationId };
        w.Colour = await AiTraitAsync(s, p, "Colour", TraitTypes.Category, "Red", "Yellow");
        w.Ripe = await AiTraitAsync(s, p, "Ripe", TraitTypes.Boolean);
        w.Leaf = await AiTraitAsync(s, p, "Leaf", TraitTypes.Scale, lessReliable: true, "Low", "High");
        return w;
    }

    private static async Task<TraitDefinition> AiTraitAsync(TestServices s, string p, string name, string type, params string[] options) =>
        await AiTraitAsync(s, p, name, type, false, options);

    private static async Task<TraitDefinition> AiTraitAsync(TestServices s, string p, string name, string type, bool lessReliable, params string[] options)
    {
        var t = await s.AddTraitAsync(p, name, type, options);
        t.AiSuggest = true;
        t.AiLessReliable = lessReliable;
        await s.Db.SaveChangesAsync();
        return t;
    }

    private static async Task<PlantObservation> AddAsync(World w, PlantDto plant, TraitDefinition trait, object value, bool confirmed = true, DateOnly? on = null,
        string source = ObservationSources.Typed, string? confidence = null, string? reason = null)
    {
        var row = new PlantObservation
        {
            ProjectId = w.P, PlantId = plant.PlantId, TraitId = trait.Id, ObservedOn = on ?? Old,
            Source = confirmed ? source : ObservationSources.AiSuggested, Confirmed = confirmed, CreatedAt = DateTime.UtcNow,
            AiConfidence = confirmed ? null : confidence ?? "medium", AiReason = confirmed ? null : reason ?? "Looks right.",
        };
        if (value is string label) row.OptionId = trait.Options.Single(o => o.Label == label).Id;
        else row.BoolValue = (bool)value;
        w.S.Db.PlantObservations.Add(row);
        await w.S.Db.SaveChangesAsync();
        return row;
    }

    private static async Task<PlantPhoto> PhotoAsync(World w, PlantDto plant, DateTime createdAt, string? project = null)
    {
        var id = Guid.NewGuid();
        var photo = new PlantPhoto
        {
            ProjectId = project ?? w.P, PhotoId = id, PlantId = plant.PlantId, TakenOn = Old, ObjectKey = $"k/{id:N}", ThumbKey = $"k/{id:N}.t",
            Width = 10, Height = 10, Bytes = 10, CreatedAt = createdAt,
        };
        w.S.Db.PlantPhotos.Add(photo);
        await w.S.Db.SaveChangesAsync();
        return photo;
    }

    private static string Ids(params TraitDefinition[] traits) => string.Join(',', traits.Select(t => t.Id));

    private static GroupDto Group(GroupsDto dto, params string[] labels) =>
        dto.Groups.Single(g => g.Values.Select(v => v.Label).SequenceEqual(labels));

    // ---- grouping ----

    [Fact]
    public async Task Plants_are_grouped_by_the_chosen_traits_values_biggest_group_first()
    {
        var w = await NewAsync();
        await w.S.ScoreAsync(w.P, w.Plants.Take(3), w.Colour, "Red");
        await w.S.ScoreAsync(w.P, w.Plants.Skip(3).Take(2), w.Colour, "Yellow");
        await w.S.ScoreAsync(w.P, w.Plants.Take(2), w.Ripe, true);
        await w.S.ScoreAsync(w.P, w.Plants.Skip(2).Take(3), w.Ripe, false);

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe)))!;

        Assert.Equal(new[] { w.Colour.Id, w.Ripe.Id }, dto.TraitIds);
        Assert.Equal(3, dto.Groups.Count);
        Assert.Equal(new[] { 2, 2, 1 }, dto.Groups.Select(g => g.PlantCount));
        var redYes = Group(dto, "Red", "Yes");
        Assert.Equal($"{w.Colour.Id}:{w.Colour.Options.Single(o => o.Label == "Red").Id},{w.Ripe.Id}:1", redYes.Key);
        Assert.Equal(new[] { w.Colour.Id, w.Ripe.Id }, redYes.Values.Select(v => v.TraitId));
        Assert.Equal(2, Group(dto, "Yellow", "No").PlantCount);
        Assert.Equal(1, Group(dto, "Red", "No").PlantCount);
        Assert.Equal(1, dto.Unsure.PlantCount);   // the sixth plant has nothing
        Assert.Equal(6, dto.TotalPlants);
        Assert.False(dto.Truncated);
        Assert.Null(dto.Scoring);
    }

    [Fact]
    public async Task The_newest_confirmed_value_is_the_plants_value()
    {
        var w = await NewAsync(2);
        await AddAsync(w, w.Plants[0], w.Colour, "Red", on: Old);
        await AddAsync(w, w.Plants[0], w.Colour, "Yellow", on: Newer);

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        var group = Assert.Single(dto.Groups);
        Assert.Equal("Yellow", group.Values[0].Label);
    }

    [Fact]
    public async Task A_confirmed_value_beats_a_newer_unconfirmed_AI_suggestion()
    {
        var w = await NewAsync(2);
        await AddAsync(w, w.Plants[0], w.Colour, "Red", on: Old);
        await AddAsync(w, w.Plants[0], w.Colour, "Yellow", confirmed: false, on: Newer);

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        var group = Assert.Single(dto.Groups);
        Assert.Equal("Red", group.Values[0].Label);
        Assert.Equal(1, group.ConfirmedCount);
    }

    [Fact]
    public async Task A_confirmed_AI_value_counts_as_confirmed_and_an_unconfirmed_one_is_used_when_nothing_else_exists()
    {
        var w = await NewAsync(3);
        await AddAsync(w, w.Plants[0], w.Colour, "Red", confirmed: true, source: ObservationSources.AiSuggested);   // accepted suggestion
        await AddAsync(w, w.Plants[1], w.Colour, "Red", confirmed: false);                                          // still a suggestion
        var other = await AddAsync(w, w.Plants[1], w.Colour, "Yellow", confirmed: false, on: Newer);                // newer suggestion wins among suggestions

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        Assert.Equal(1, Group(dto, "Red").PlantCount);
        Assert.Equal(1, Group(dto, "Red").ConfirmedCount);
        Assert.Equal(1, Group(dto, "Yellow").PlantCount);
        Assert.Equal(0, Group(dto, "Yellow").ConfirmedCount);
        var members = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), Group(dto, "Yellow").Key, 1, 50))!;
        Assert.Equal(other.Id, members.Items.Single().Values.Single().ObservationId);
    }

    [Fact]
    public async Task A_plant_missing_a_chosen_trait_goes_to_unsure_and_the_count_is_per_trait()
    {
        var w = await NewAsync(4);
        await w.S.ScoreAsync(w.P, w.Plants, w.Colour, "Red");
        await w.S.ScoreAsync(w.P, w.Plants.Take(2), w.Ripe, true);   // two plants have no "Ripe" ("can't tell" writes nothing)

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe)))!;

        Assert.Equal(2, Assert.Single(dto.Groups).PlantCount);
        Assert.Equal(2, dto.Unsure.PlantCount);
        Assert.Equal(0, dto.Unsure.MissingByTrait.Single(m => m.TraitId == w.Colour.Id).PlantCount);
        Assert.Equal(2, dto.Unsure.MissingByTrait.Single(m => m.TraitId == w.Ripe.Id).PlantCount);
        var unsure = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe), "unsure", 1, 50))!;
        Assert.Equal(2, unsure.TotalCount);
        Assert.All(unsure.Items, m =>
        {
            Assert.Equal("Red", m.Values[0].Label);
            Assert.Null(m.Values[1].Value);
            Assert.Null(m.Values[1].Label);
            Assert.Null(m.Values[1].ObservationId);
        });
    }

    [Fact]
    public async Task With_no_traits_chosen_or_available_everything_is_unsure_without_error()
    {
        var w = await NewAsync(2);
        foreach (var t in new[] { w.Colour, w.Ripe, w.Leaf }) t.AiSuggest = false;
        await w.S.Db.SaveChangesAsync();

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, null))!;

        Assert.Empty(dto.Traits);
        Assert.Empty(dto.Groups);
        Assert.Equal(2, dto.Unsure.PlantCount);
    }

    [Fact]
    public async Task A_trait_scored_only_in_another_population_is_not_a_default_trait_but_can_still_be_chosen()
    {
        var w = await NewAsync(3);
        var founder = (await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 })).Items.First(p => p.PopulationId != w.Pop);
        await AddAsync(w, founder, w.Ripe, true, confirmed: false);
        foreach (var plant in w.Plants) await AddAsync(w, plant, w.Colour, "Red", confirmed: false);

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, null))!;

        Assert.Equal([w.Colour.Id], dto.TraitIds);
        Assert.Equal((3, 0), (Assert.Single(dto.Groups).PlantCount, dto.Unsure.PlantCount));
        Assert.Contains(dto.Traits, t => t.Id == w.Ripe.Id && !t.Selected);
        Assert.Equal(3, (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe)))!.Unsure.PlantCount);
    }

    [Fact]
    public async Task The_default_traits_are_the_AI_traits_that_are_not_less_reliable_at_most_six()
    {
        var w = await NewAsync(1);
        var extra = new List<TraitDefinition>();
        for (var i = 0; i < 7; i++) extra.Add(await AiTraitAsync(w.S, w.P, "Extra " + i, TraitTypes.Boolean));
        var archived = await AiTraitAsync(w.S, w.P, "Old", TraitTypes.Boolean);
        archived.IsArchived = true;
        await w.S.AddTraitAsync(w.P, "Not AI", TraitTypes.Category, "A", "B");
        await w.S.Db.SaveChangesAsync();

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, null))!;

        Assert.Equal(6, dto.TraitIds.Count);
        Assert.DoesNotContain(w.Leaf.Id, dto.TraitIds);
        Assert.DoesNotContain(archived.Id, dto.TraitIds);
        Assert.Equal(new[] { w.Colour.Id, w.Ripe.Id }, dto.TraitIds.Take(2));
        // The toggles: every usable AI trait, chosen or not, archived and plain traits left out.
        Assert.Equal(10, dto.Traits.Count);
        Assert.Equal(6, dto.Traits.Count(t => t.Selected));
        Assert.True(dto.Traits.Single(t => t.Id == w.Leaf.Id).LessReliable);
        Assert.Equal(new[] { "Low", "High" }, dto.Traits.Single(t => t.Id == w.Leaf.Id).Options.Select(o => o.Label));
    }

    [Fact]
    public async Task More_than_200_groups_merge_the_smallest_into_other()
    {
        var w = await NewAsync(1);
        var big = await AiTraitAsync(w.S, w.P, "Big", TraitTypes.Category, Enumerable.Range(1, 15).Select(i => "A" + i).ToArray());
        var big2 = await AiTraitAsync(w.S, w.P, "Big2", TraitTypes.Category, Enumerable.Range(1, 15).Select(i => "B" + i).ToArray());
        var f = await w.S.CrossAsync(w.P, await w.S.FounderAsync(w.P), await w.S.FounderAsync(w.P), "Many", count: 230);
        var pop = f.Plants[0].PopulationId;
        // 225 different pairs (15 x 15), one plant each, and five more plants repeating the first pair.
        var i = 0;
        foreach (var a in big.Options)
        foreach (var b in big2.Options)
        {
            w.S.Db.PlantObservations.Add(Row(w, f.Plants[i], big, a.Id));
            w.S.Db.PlantObservations.Add(Row(w, f.Plants[i], big2, b.Id));
            i++;
        }
        for (; i < 230; i++)
        {
            w.S.Db.PlantObservations.Add(Row(w, f.Plants[i], big, big.Options[0].Id));
            w.S.Db.PlantObservations.Add(Row(w, f.Plants[i], big2, big2.Options[0].Id));
        }
        await w.S.Db.SaveChangesAsync();

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, pop, Ids(big, big2)))!;

        Assert.Equal(GroupService.MaxGroups, dto.Groups.Count);
        Assert.True(dto.Truncated);
        Assert.Equal(6, dto.Groups[0].PlantCount);                       // the repeated pair stays, biggest first
        var other = dto.Groups[^1];
        Assert.True(other.IsOther);
        Assert.Equal("other", other.Key);
        Assert.Empty(other.Values);
        Assert.Equal(225 - 199, other.PlantCount);                      // 225 groups: 199 kept, 26 merged
        Assert.Equal(230, dto.Groups.Sum(g => g.PlantCount));
        Assert.DoesNotContain(dto.Groups.Take(199), g => g.IsOther);
        var members = (await w.S.Groups.GetGroupPlantsAsync(w.P, pop, Ids(big, big2), "other", 1, 100))!;
        Assert.Equal(other.PlantCount, members.TotalCount);
        // A kept group's members are not in other.
        var kept = (await w.S.Groups.GetGroupPlantsAsync(w.P, pop, Ids(big, big2), dto.Groups[0].Key, 1, 100))!;
        Assert.Empty(kept.Items.Select(x => x.PlantId).Intersect(members.Items.Select(x => x.PlantId)));
    }

    private static PlantObservation Row(World w, PlantDto plant, TraitDefinition trait, int optionId) => new()
    {
        ProjectId = w.P, PlantId = plant.PlantId, TraitId = trait.Id, OptionId = optionId, ObservedOn = Old,
        Source = ObservationSources.Typed, Confirmed = true, CreatedAt = DateTime.UtcNow,
    };

    [Fact]
    public async Task Values_of_a_plant_in_another_population_or_project_never_count()
    {
        var w = await NewAsync(2);
        var founder = await w.S.Db.ProjectItems.AsNoTracking().FirstAsync(i => i.ProjectId == w.P && i.PopulationId != w.Pop);
        await w.S.Db.PlantObservations.AddRangeAsync(new PlantObservation
        {
            ProjectId = w.P, PlantId = founder.PlantId, TraitId = w.Colour.Id, OptionId = w.Colour.Options[0].Id, ObservedOn = Old, CreatedAt = DateTime.UtcNow,
        });
        await w.S.Db.SaveChangesAsync();
        await w.S.ProjectAsync("u2", "p2");
        var foreign = await w.S.FounderAsync("p2");
        await w.S.Db.PlantObservations.AddAsync(new PlantObservation
        {
            ProjectId = "p2", PlantId = foreign.PlantId, TraitId = w.Colour.Id, OptionId = w.Colour.Options[0].Id, ObservedOn = Old, CreatedAt = DateTime.UtcNow,
        });
        await w.S.Db.SaveChangesAsync();

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        Assert.Empty(dto.Groups);
        Assert.Equal(2, dto.Unsure.PlantCount);
        Assert.Equal(2, dto.TotalPlants);
    }

    // ---- summary content ----

    [Fact]
    public async Task A_summary_never_carries_the_AI_reason_or_confidence_but_the_member_list_does_for_unconfirmed_values()
    {
        var w = await NewAsync(2);
        await AddAsync(w, w.Plants[0], w.Colour, "Red", confirmed: false, confidence: "high", reason: "SECRET-REASON looks red");
        await AddAsync(w, w.Plants[1], w.Colour, "Red", confirmed: true);

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;
        var json = JsonSerializer.Serialize(dto, new JsonSerializerOptions(JsonSerializerDefaults.Web));

        Assert.DoesNotContain("SECRET-REASON", json);
        Assert.DoesNotContain("aiReason", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("aiConfidence", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("confidence", json, StringComparison.OrdinalIgnoreCase);

        var members = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), Assert.Single(dto.Groups).Key, 1, 50))!;
        var ai = members.Items.Single(m => m.PlantId == w.Plants[0].PlantId).Values.Single();
        Assert.False(ai.Confirmed);
        Assert.Equal("high", ai.AiConfidence);
        Assert.Equal("SECRET-REASON looks red", ai.AiReason);
        var typed = members.Items.Single(m => m.PlantId == w.Plants[1].PlantId).Values.Single();
        Assert.True(typed.Confirmed);
        Assert.Null(typed.AiConfidence);
        Assert.Null(typed.AiReason);
    }

    [Fact]
    public async Task Previews_are_at_most_eight_newest_photos_of_this_populations_plants_only()
    {
        var w = await NewAsync(10);
        await w.S.ScoreAsync(w.P, w.Plants, w.Colour, "Red");
        var newest = new Dictionary<string, Guid>();
        var t = new DateTime(2026, 7, 1, 0, 0, 0, DateTimeKind.Utc);
        foreach (var plant in w.Plants.Take(9))
        {
            await PhotoAsync(w, plant, t);
            newest[plant.PlantId] = (await PhotoAsync(w, plant, t.AddHours(1))).PhotoId;
            t = t.AddDays(1);
        }
        // A plant of another project with a photo; it must never appear.
        await w.S.ProjectAsync("u2", "p2");
        var foreign = await w.S.FounderAsync("p2");
        var foreignPhoto = await PhotoAsync(w, foreign, t, project: "p2");

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        var group = Assert.Single(dto.Groups);
        Assert.Equal(GroupService.MaxPreview, group.PreviewPhotoIds.Count);
        Assert.All(group.PreviewPhotoIds, id => Assert.Contains(id, newest.Values));
        Assert.DoesNotContain(foreignPhoto.PhotoId, group.PreviewPhotoIds);
        Assert.Equal(9, dto.WithPhotos);
    }

    [Fact]
    public async Task Decision_counts_cover_each_group_and_the_unsure_group()
    {
        var w = await NewAsync(5);
        await w.S.ScoreAsync(w.P, w.Plants.Take(3), w.Colour, "Red");
        var set = async (int i, string d) => await w.S.Selection.SetDecisionAsync(w.P, w.Pop, w.Plants[i].PlantId, new SetDecisionRequest { Decision = d });
        await set(0, "keep"); await set(1, "maybe"); await set(3, "discard");

        var dto = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!;

        var counts = Assert.Single(dto.Groups).DecisionCounts;
        Assert.Equal((1, 1, 0, 1), (counts.Keep, counts.Maybe, counts.Discard, counts.Undecided));
        var unsure = dto.Unsure.DecisionCounts;
        Assert.Equal((0, 0, 1, 1), (unsure.Keep, unsure.Maybe, unsure.Discard, unsure.Undecided));
    }

    [Fact]
    public async Task A_running_score_run_is_reported_as_still_scoring_and_a_finished_one_is_not()
    {
        var w = await NewAsync(4);
        var run = new AiRun
        {
            Id = Guid.NewGuid(), ProjectId = w.P, PopulationId = w.Pop, UserId = "u1", Kind = AiRunKinds.Score, Status = AiRunStatuses.Running,
            TotalItems = 4, DoneItems = 1, QueuedAt = DateTime.UtcNow, TraitIds = new[] { w.Colour.Id },
        };
        w.S.Db.AiRuns.Add(run);
        var statuses = new[] { AiItemStatuses.Done, AiItemStatuses.Pending, AiItemStatuses.Held, AiItemStatuses.Running };
        for (var i = 0; i < 4; i++)
            w.S.Db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = w.P, PlantId = w.Plants[i].PlantId, Status = statuses[i] });
        await w.S.Db.SaveChangesAsync();

        var going = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, null))!;

        Assert.NotNull(going.Scoring);
        Assert.Equal((AiRunStatuses.Running, 4, 1, 3), (going.Scoring!.Status, going.Scoring.Total, going.Scoring.Done, going.Scoring.StillScoring));

        run.Status = AiRunStatuses.Done;
        await w.S.Db.SaveChangesAsync();
        Assert.Null((await w.S.Groups.GetGroupsAsync(w.P, w.Pop, null))!.Scoring);
    }

    // ---- ranking stays confirmed-only ----

    [Fact]
    public async Task The_ranking_ignores_an_AI_suggestion_that_the_groups_show()
    {
        var w = await NewAsync(2);
        w.Ripe.Direction = TraitDirections.Higher;
        await w.S.Db.SaveChangesAsync();
        await w.S.Traits.SetTargetAsync(w.P, w.Ripe.Id, new TraitTargetRequest { Weight = 3 });
        await AddAsync(w, w.Plants[0], w.Ripe, true, confirmed: false);
        await AddAsync(w, w.Plants[1], w.Ripe, false, confirmed: true);

        var groups = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Ripe)))!;
        var ranking = (await w.S.Selection.GetRankingAsync(w.P, w.Pop, new RankingQuery(1, 50, null, null, null)))!;
        var values = await RankingValues.LoadAsync(w.S.Db, w.P, w.Pop, new[] { w.Ripe.Id });

        Assert.Equal(2, groups.Groups.Sum(g => g.PlantCount));     // both plants have a value in the groups
        Assert.Equal(w.Plants[1].PlantId, Assert.Single(values).PlantId);   // only the confirmed one ranks
        Assert.True(ranking.Items.Items.Single(i => i.PlantId == w.Plants[0].PlantId).Incomplete);
    }

    // ---- parameters ----

    [Fact]
    public async Task Seven_traits_is_a_400_and_six_is_fine()
    {
        var w = await NewAsync(1);
        var all = new List<TraitDefinition> { w.Colour, w.Ripe, w.Leaf };
        for (var i = 0; i < 4; i++) all.Add(await AiTraitAsync(w.S, w.P, "T" + i, TraitTypes.Boolean));

        await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(all.ToArray())), "too_many_traits", 400);
        var six = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(all.Take(6).ToArray())))!;
        Assert.Equal(6, six.TraitIds.Count);
        // The same id twice counts once.
        var twice = (await w.S.Groups.GetGroupsAsync(w.P, w.Pop, $"{w.Colour.Id},{w.Colour.Id}"))!;
        Assert.Single(twice.TraitIds);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("1,,2")]
    [InlineData("-1")]
    [InlineData("1;2")]
    [InlineData("1.5")]
    [InlineData("99999999999")]
    [InlineData("0")]
    public async Task A_bad_trait_list_is_a_400(string traitIds)
    {
        var w = await NewAsync(1);

        await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, traitIds), "invalid_input", 400);
    }

    [Fact]
    public async Task A_trait_of_another_project_or_a_missing_one_is_404_and_an_own_trait_the_AI_may_not_suggest_is_400()
    {
        var w = await NewAsync(1);
        await w.S.ProjectAsync("u2", "p2");
        var foreign = await AiTraitAsync(w.S, "p2", "Foreign", TraitTypes.Boolean);
        var plain = await w.S.AddTraitAsync(w.P, "Plain", TraitTypes.Category, "A", "B");
        var archived = await AiTraitAsync(w.S, w.P, "Archived", TraitTypes.Boolean);
        archived.IsArchived = true;
        await w.S.Db.SaveChangesAsync();

        var foreignError = await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, foreign.Id.ToString()), "trait_not_found", 404);
        var missingError = await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, "987654"), "trait_not_found", 404);
        Assert.Equal(missingError.Message, foreignError.Message);
        await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, plain.Id.ToString()), "ai_trait_type", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupsAsync(w.P, w.Pop, archived.Id.ToString()), "ai_trait_type", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, foreign.Id.ToString(), "unsure", 1, 10), "trait_not_found", 404);
    }

    [Fact]
    public async Task An_unknown_population_is_null_for_both_reads()
    {
        var w = await NewAsync(1);

        Assert.Null(await w.S.Groups.GetGroupsAsync(w.P, 987654, null));
        Assert.Null(await w.S.Groups.GetGroupPlantsAsync(w.P, 987654, null, "unsure", 1, 10));
    }

    // ---- members ----

    [Fact]
    public async Task Members_are_paged_in_tag_order_with_photo_decision_and_values()
    {
        var w = await NewAsync(5);
        await w.S.ScoreAsync(w.P, w.Plants, w.Colour, "Red");
        var photo = await PhotoAsync(w, w.Plants[0], DateTime.UtcNow);
        await w.S.Selection.SetDecisionAsync(w.P, w.Pop, w.Plants[0].PlantId, new SetDecisionRequest { Decision = "keep" });
        var key = Assert.Single((await w.S.Groups.GetGroupsAsync(w.P, w.Pop, Ids(w.Colour)))!.Groups).Key;

        var first = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 1, 2))!;
        var last = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 3, 2))!;

        Assert.Equal((5, 1, 2, 3), (first.TotalCount, first.Page, first.PageSize, first.TotalPages));
        Assert.Equal(2, first.Items.Count);
        Assert.Single(last.Items);
        var tags = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 1, 100))!.Items.Select(i => i.Tag).ToList();
        Assert.Equal(tags.OrderBy(x => x, StringComparer.Ordinal), tags);
        var withPhoto = Assert.Single((await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 1, 100))!.Items, i => i.PlantId == w.Plants[0].PlantId);
        Assert.Equal(photo.PhotoId, withPhoto.ThumbPhotoId);
        Assert.Equal("keep", withPhoto.Decision);
        Assert.Equal("Red", withPhoto.Values.Single().Label);
        Assert.True(withPhoto.Values.Single().Confirmed);
    }

    [Fact]
    public async Task The_page_size_is_capped_at_100_and_the_page_is_bounded()
    {
        var w = await NewAsync(1);
        await w.S.ScoreAsync(w.P, w.Plants, w.Colour, "Red");

        var big = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), "unsure", 1, 5000))!;
        var negative = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), "unsure", -4, 0))!;
        var far = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), "unsure", int.MaxValue, 10))!;

        Assert.Equal(100, big.PageSize);
        Assert.Equal((1, 1), (negative.Page, negative.PageSize));
        Assert.Equal(100_000, far.Page);
        Assert.Empty(far.Items);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    [InlineData("abc")]
    [InlineData("1:2:3")]
    [InlineData("1:")]
    [InlineData(":2")]
    [InlineData("1:2,")]
    [InlineData("1:-2")]
    [InlineData("1:2 ; DROP TABLE plant_observations")]
    [InlineData("1:2,2:3,3:4,4:5,5:6,6:7,7:8")]
    [InlineData("1234567890123:1")]
    [InlineData("UNSURE")]
    public async Task A_malformed_key_is_a_400(string? key)
    {
        var w = await NewAsync(1);

        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 1, 10), "invalid_input", 400);
    }

    [Fact]
    public async Task A_key_too_long_is_a_400()
    {
        var w = await NewAsync(1);

        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), new string('1', 101), 1, 10), "invalid_input", 400);
    }

    [Fact]
    public async Task A_key_that_does_not_match_the_chosen_traits_is_a_400()
    {
        var w = await NewAsync(1);
        var red = w.Colour.Options.Single(o => o.Label == "Red").Id;
        var leafLow = w.Leaf.Options[0].Id;

        // Wrong trait, missing trait, traits in another order, an option of another trait, a boolean that is not 0 or 1.
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), $"{w.Ripe.Id}:1", 1, 10), "invalid_input", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe), $"{w.Colour.Id}:{red}", 1, 10), "invalid_input", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour, w.Ripe), $"{w.Ripe.Id}:1,{w.Colour.Id}:{red}", 1, 10), "invalid_input", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), $"{w.Colour.Id}:{leafLow}", 1, 10), "invalid_input", 400);
        await TestServices.Rejects(() => w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Ripe), $"{w.Ripe.Id}:2", 1, 10), "invalid_input", 400);
    }

    [Fact]
    public async Task A_valid_key_that_nobody_has_is_an_empty_page()
    {
        var w = await NewAsync(2);
        var yellow = w.Colour.Options.Single(o => o.Label == "Yellow").Id;

        var page = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), $"{w.Colour.Id}:{yellow}", 1, 10))!;
        var other = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), "other", 1, 10))!;

        Assert.Equal(0, page.TotalCount);
        Assert.Empty(page.Items);
        Assert.Equal(0, other.TotalCount);
    }

    [Fact]
    public async Task Members_never_include_a_plant_outside_the_population()
    {
        var w = await NewAsync(2);
        var founder = await w.S.Db.ProjectItems.AsNoTracking().FirstAsync(i => i.ProjectId == w.P && i.PopulationId != w.Pop);
        w.S.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = w.P, PlantId = founder.PlantId, TraitId = w.Colour.Id, OptionId = w.Colour.Options[0].Id, ObservedOn = Old, CreatedAt = DateTime.UtcNow,
        });
        await w.S.Db.SaveChangesAsync();
        var key = $"{w.Colour.Id}:{w.Colour.Options[0].Id}";

        var page = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), key, 1, 100))!;
        var unsure = (await w.S.Groups.GetGroupPlantsAsync(w.P, w.Pop, Ids(w.Colour), "unsure", 1, 100))!;

        Assert.Empty(page.Items);
        Assert.DoesNotContain(unsure.Items, i => i.PlantId == founder.PlantId);
        Assert.Equal(2, unsure.TotalCount);
    }
}
