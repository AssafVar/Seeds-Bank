using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Services;

// Step 9, S3: an AI suggestion carries the model's confidence, reason and run; confirming or editing it clears all
// three (they described a guess nobody stands behind any more) and moves the "ranking changed" marker.
public class AiObservationMetadataTests
{
    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public PlantDto Plant = null!;
        public int PopulationId;
        public TraitDefinition Colour = null!;
        public TraitDefinition Weight = null!;
    }

    private static async Task<World> NewAsync()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: 2);
        return new World
        {
            S = s, P = p, Plant = f1.Plants[0], PopulationId = f1.Plants[0].PopulationId,
            Colour = await s.AddTraitAsync(p, "Colour", TraitTypes.Category, "Red", "Yellow"),
            Weight = await s.AddTraitAsync(p, "Weight", TraitTypes.Number),
        };
    }

    private static async Task<PlantObservation> SuggestionAsync(World w, TraitDefinition trait, Guid? runId = null, DateTime? createdAt = null)
    {
        var row = new PlantObservation
        {
            ProjectId = w.P, PlantId = w.Plant.PlantId, TraitId = trait.Id, ObservedOn = new DateOnly(2026, 6, 1),
            Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = createdAt ?? DateTime.UtcNow,
            AiConfidence = "high", AiReason = "Looks yellow.", AiRunId = runId ?? Guid.NewGuid(),
            ClientId = SeedsBank.Server.Services.Ai.AiClientIds.For(runId ?? Guid.NewGuid(), w.Plant.PlantId, trait.Id),
        };
        if (trait.Type == TraitTypes.Number) row.NumericValue = 5; else row.OptionId = trait.Options[0].Id;
        w.S.Db.PlantObservations.Add(row);
        await w.S.Db.SaveChangesAsync();
        return row;
    }

    private static async Task<PlantObservation> StoredAsync(World w, long id) => await w.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == id);

    [Fact]
    public async Task The_observation_list_and_the_dto_show_confidence_and_reason_of_an_unconfirmed_suggestion_only()
    {
        var w = await NewAsync();
        var ai = await SuggestionAsync(w, w.Colour);
        await w.S.ScoreAsync(w.P, [w.Plant], w.Weight, 4.5);

        var page = (await w.S.Observations.GetObservationsAsync(w.P, w.Plant.PlantId, null, 1, 25))!;

        var suggestion = page.Items.Single(o => o.Id == ai.Id);
        Assert.Equal((ObservationSources.AiSuggested, false, "high", "Looks yellow."), (suggestion.Source, suggestion.Confirmed, suggestion.AiConfidence, suggestion.AiReason));
        var typed = page.Items.Single(o => o.Id != ai.Id);
        Assert.Equal((null, null), (typed.AiConfidence, typed.AiReason));
        var json = JsonSerializer.Serialize(suggestion, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("\"aiConfidence\":\"high\"", json);
        Assert.Contains("\"aiReason\":\"Looks yellow.\"", json);
        Assert.DoesNotContain("aiRunId", json);
    }

    [Fact]
    public async Task Confirming_without_a_value_clears_confidence_reason_and_run_and_stamps_the_time()
    {
        var w = await NewAsync();
        var ai = await SuggestionAsync(w, w.Colour);

        var confirmed = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null);

        Assert.Equal((null, null, true, ObservationSources.AiSuggested), (confirmed!.AiConfidence, confirmed.AiReason, confirmed.Confirmed, confirmed.Source));
        var row = await StoredAsync(w, ai.Id);
        Assert.Equal((null, null, null), (row.AiConfidence, row.AiReason, row.AiRunId));
        Assert.NotNull(row.ConfirmedAt);
        Assert.True(row.ConfirmedAt > ai.CreatedAt);
        // The reserved client id stays: it is what makes a retry of this confirm answer with the row as it is.
        Assert.Equal(ai.ClientId, row.ClientId);
    }

    [Fact]
    public async Task Confirming_with_a_value_clears_them_too_and_the_retry_is_still_idempotent()
    {
        var w = await NewAsync();
        var ai = await SuggestionAsync(w, w.Colour);

        var first = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, new ConfirmObservationRequest { OptionId = w.Colour.Options[1].Id });
        var second = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, new ConfirmObservationRequest { OptionId = w.Colour.Options[1].Id });

        Assert.Equal((ObservationSources.Typed, null, null), (first!.Source, first.AiConfidence, first.AiReason));
        Assert.Equal(JsonSerializer.Serialize(first), JsonSerializer.Serialize(second));
        var row = await StoredAsync(w, ai.Id);
        Assert.Equal((null, null, null), (row.AiConfidence, row.AiReason, row.AiRunId));
        Assert.NotNull(row.ConfirmedAt);
    }

    [Fact]
    public async Task A_typed_edit_of_a_suggestion_clears_the_ai_fields_and_stamps_the_time()
    {
        var w = await NewAsync();
        var ai = await SuggestionAsync(w, w.Weight);

        var updated = await w.S.Observations.UpdateAsync(w.P, w.Plant.PlantId, ai.Id, new UpdateObservationRequest { Value = JsonDocument.Parse("7").RootElement.Clone() });

        Assert.Equal((ObservationSources.Typed, true, null, null), (updated!.Source, updated.Confirmed, updated.AiConfidence, updated.AiReason));
        var row = await StoredAsync(w, ai.Id);
        Assert.Equal((null, null, null), (row.AiConfidence, row.AiReason, row.AiRunId));
        Assert.NotNull(row.ConfirmedAt);
    }

    [Fact]
    public async Task Rejecting_a_suggestion_deletes_it()
    {
        var w = await NewAsync();
        var ai = await SuggestionAsync(w, w.Colour);

        Assert.True(await w.S.Observations.DeleteAsync(w.P, w.Plant.PlantId, ai.Id));

        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    [Fact]
    public async Task Confirming_a_suggestion_moves_the_ranking_marker_so_an_earlier_decision_is_flagged_for_review()
    {
        var w = await NewAsync();
        await w.S.Traits.SetTargetAsync(w.P, w.Weight.Id, new TraitTargetRequest { Weight = 3 });
        var ai = await SuggestionAsync(w, w.Weight, createdAt: DateTime.UtcNow.AddHours(-1));
        await w.S.Selection.SetDecisionAsync(w.P, w.PopulationId, w.Plant.PlantId, new SetDecisionRequest { Decision = "keep" });
        var query = new RankingQuery(1, 50, null, null, null);

        // An unconfirmed suggestion never moved the marker.
        var before = (await w.S.Selection.GetRankingAsync(w.P, w.PopulationId, query))!;
        Assert.False(before.Items.Items.Single(i => i.PlantId == w.Plant.PlantId).Decision!.RankingChanged);

        await Task.Delay(10);
        await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null);

        var after = (await w.S.Selection.GetRankingAsync(w.P, w.PopulationId, query))!;
        Assert.True(after.Items.Items.Single(i => i.PlantId == w.Plant.PlantId).Decision!.RankingChanged);
    }
}
