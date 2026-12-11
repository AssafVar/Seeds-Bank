using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Seeds;

// Recording crosses: cross-batch, cross-preview, father-candidates.
public class CrossBatchTests
{
    private const string P = "p1";

    // p1 (user u1): Roma F1 of `mothers` kept plants (pop MotherPop) and Cherry F1 of 2 kept plants (pop FatherPop).
    // p2 (user u2) and p3 (user u1) each hold one plant of their own.
    public sealed record World(TestServices S, int MotherPop, List<PlantDto> Mothers, int FatherPop, List<PlantDto> Fathers, PlantDto Foreign, PlantDto OtherOwn);

    private static async Task<World> NewAsync(int mothers = 3, PedigreeOptions? options = null)
    {
        var s = TestServices.Create(options);
        await s.ProjectAsync("u1", P);
        var a = await s.FounderAsync(P);
        var b = await s.FounderAsync(P);
        var roma = await s.CrossAsync(P, a, b, "Roma", count: mothers);
        var c = await s.FounderAsync(P);
        var d = await s.FounderAsync(P);
        var cherry = await s.CrossAsync(P, c, d, "Cherry", count: 2);
        await s.KeepAsync(P, roma.Plants[0].PopulationId, roma.Plants.ToArray());
        await s.KeepAsync(P, cherry.Plants[0].PopulationId, cherry.Plants.ToArray());
        await s.ProjectAsync("u2", "p2");
        var foreign = await s.FounderAsync("p2");
        await s.ProjectAsync("u1", "p3");
        var other = await s.FounderAsync("p3");
        return new World(s, roma.Plants[0].PopulationId, roma.Plants, cherry.Plants[0].PopulationId, cherry.Plants, foreign, other);
    }

    private static async Task<List<Pollination>> RowsAsync(World w) => await w.S.Db.Pollinations.AsNoTracking().OrderBy(p => p.Id).ToListAsync();

    // ---- creating ----

    [Fact]
    public async Task One_father_onto_N_mothers_makes_N_cross_rows_with_one_batch_one_date_and_no_plants()
    {
        var w = await NewAsync();
        var plantsBefore = await w.S.Db.ProjectItems.CountAsync();
        var batch = Guid.NewGuid();

        var result = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: batch, on: new DateOnly(2026, 5, 12));

        Assert.False(result.Replayed);
        Assert.Equal(batch, result.BatchId);
        Assert.Equal(w.Mothers.Select(m => m.PlantId), result.Pollinations.Select(p => p.Mother!.PlantId));
        Assert.All(result.Pollinations, p =>
        {
            Assert.False(p.IsSelf);
            Assert.Equal(w.Fathers[0].PlantId, p.Father!.PlantId);
            Assert.Equal(new DateOnly(2026, 5, 12), p.PollinatedOn);
        });
        var rows = await RowsAsync(w);
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.Equal(batch, r.BatchId));
        Assert.Equal(plantsBefore, await w.S.Db.ProjectItems.CountAsync());
        Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow), (await w.S.CrossBatchAsync(P, w.Fathers[1], w.Mothers.Take(1), w.MotherPop)).Pollinations[0].PollinatedOn);
    }

    [Fact]
    public async Task Also_reverse_makes_2N_rows_forward_first_and_undo_removes_all_of_them()
    {
        var w = await NewAsync();
        var batch = Guid.NewGuid();

        var result = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true, batchId: batch);

        Assert.Equal(6, result.Pollinations.Count);
        Assert.All(result.Pollinations.Take(3), p => Assert.Equal(w.Fathers[0].PlantId, p.Father!.PlantId));
        Assert.All(result.Pollinations.Skip(3), p => Assert.Equal(w.Fathers[0].PlantId, p.Mother!.PlantId));
        Assert.Equal(w.Mothers.Select(m => m.PlantId), result.Pollinations.Skip(3).Select(p => p.Father!.PlantId));
        Assert.All(result.Pollinations, p => Assert.False(p.IsSelf));

        Assert.True(await w.S.Pollinations.UndoBatchAsync(P, batch));
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task Undo_is_refused_once_any_lot_exists()
    {
        var w = await NewAsync();
        var batch = Guid.NewGuid();
        var result = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: batch);
        await w.S.Pollinations.AddLotAsync(P, result.Pollinations[1].Id, new SeedLotRequest { SeedCount = 5 });

        await TestServices.Rejects(() => w.S.Pollinations.UndoBatchAsync(P, batch), PedigreeCodes.HasLots, 409);
        Assert.Equal(3, (await RowsAsync(w)).Count);
    }

    [Fact]
    public async Task A_father_in_a_different_population_than_the_mothers_is_accepted_and_the_invariant_holds()
    {
        var w = await NewAsync();

        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true);

        var rows = await RowsAsync(w);
        Assert.DoesNotContain(rows, r => r.IsSelf);
        Assert.DoesNotContain(rows, r => r.MotherPlantId == r.FatherPlantId);
    }

    [Fact]
    public async Task A_parent_deleted_later_keeps_its_tag_on_the_cross()
    {
        var w = await NewAsync();
        var result = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop);
        var tag = w.Fathers[0].Tag;

        await w.S.Plants.DeleteAsync(P, w.Fathers[0].PlantId, confirm: true);

        var po = await w.S.Pollinations.GetAsync(P, result.Pollinations[0].Id);
        Assert.True(po!.Father!.Removed);
        Assert.Equal(tag, po.Father.Tag);
    }

    // ---- shape ----

    [Fact]
    public async Task Mother_equal_to_father_is_self_cross_and_nothing_is_saved()
    {
        var w = await NewAsync();

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Mothers[0], w.Mothers, w.MotherPop), PedigreeCodes.SelfCross, 400);

        Assert.Equal("motherPlantIds", ex.Field);
        Assert.Equal(new[] { w.Mothers[0].PlantId }, ex.PlantIds);
        Assert.Contains("Mark selfed", ex.Message);
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task A_differently_spelled_id_never_becomes_a_self_row_it_is_just_unknown()
    {
        var w = await NewAsync();
        var father = new PlantDto { PlantId = w.Mothers[0].PlantId.ToUpperInvariant() + " " };
        var request = new CrossBatchRequest
        {
            FatherPlantId = w.Mothers[0].PlantId, MotherPlantIds = new() { father.PlantId },
            ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
        };

        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, request), PedigreeCodes.ParentNotFound, 400);
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task Bad_shapes_are_refused_before_any_lookup()
    {
        var w = await NewAsync();
        CrossBatchRequest Req(string? father, List<string>? mothers, Guid? id = null, int? pop = null) => new()
        {
            FatherPlantId = father, MotherPlantIds = mothers!, ClientBatchId = id ?? Guid.NewGuid(), ExpectKeepInPopulationId = pop ?? w.MotherPop,
        };
        var f = w.Fathers[0].PlantId;
        var m = w.Mothers[0].PlantId;

        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, new())), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, null)), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, Enumerable.Range(0, 501).Select(i => "p" + i).ToList())), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, new() { m, m })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, new() { " " })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, new() { new string('x', 256) })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(null, new() { m })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(" ", new() { m })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(new string('x', 256), new() { m })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, Req(f, new() { m }, Guid.Empty)), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest { FatherPlantId = f, MotherPlantIds = new() { m }, ClientBatchId = Guid.NewGuid() }), PedigreeCodes.InvalidInput);
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task A_future_date_is_refused_and_a_past_date_is_kept()
    {
        var w = await NewAsync();
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, on: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(5)), PedigreeCodes.FutureDate);
        var ok = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, on: new DateOnly(2026, 5, 12));
        Assert.All(ok.Pollinations, p => Assert.Equal(new DateOnly(2026, 5, 12), p.PollinatedOn));
    }

    [Fact]
    public async Task The_quota_counts_the_reverse_rows_too()
    {
        var w = await NewAsync(options: new PedigreeOptions { MaxPollinationsPerProject = 5 });

        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true), PedigreeCodes.QuotaExceeded, 400);
        Assert.Empty(await RowsAsync(w));
        Assert.Equal(3, (await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop)).Pollinations.Count);
    }

    // ---- ids and ownership ----

    [Fact]
    public async Task Foreign_other_project_and_unknown_ids_give_the_same_answer_as_father_and_as_mother()
    {
        var w = await NewAsync();
        var mothers = w.Mothers;
        var badIds = new[] { w.Foreign.PlantId, w.OtherOwn.PlantId, "no-such-plant" };

        foreach (var bad in badIds)
        {
            var asFather = await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest
            {
                FatherPlantId = bad, MotherPlantIds = mothers.Select(m => m.PlantId).ToList(), ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
            }), PedigreeCodes.ParentNotFound, 400);
            Assert.Equal("fatherPlantId", asFather.Field);
            Assert.Equal($"There is no plant {bad} in this project.", asFather.Message);

            var asMother = await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest
            {
                FatherPlantId = w.Fathers[0].PlantId, MotherPlantIds = new() { mothers[0].PlantId, bad }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
            }), PedigreeCodes.ParentNotFound, 400);
            Assert.Equal("motherPlantIds", asMother.Field);
            Assert.Equal($"There is no plant {bad} in this project.", asMother.Message);
        }
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task The_father_is_reported_first_then_the_mothers_in_request_order()
    {
        var w = await NewAsync();
        var ex = await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest
        {
            FatherPlantId = "bad-father", MotherPlantIds = new() { "bad-2", "bad-1" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
        }), PedigreeCodes.ParentNotFound);
        Assert.Contains("bad-father", ex.Message);

        var m = await TestServices.Rejects(() => w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest
        {
            FatherPlantId = w.Fathers[0].PlantId, MotherPlantIds = new() { "bad-2", w.Mothers[0].PlantId, "bad-1" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
        }), PedigreeCodes.ParentNotFound);
        Assert.Contains("bad-2", m.Message);
    }

    [Fact]
    public async Task An_unknown_or_foreign_expected_population_is_invalid_input_with_the_same_text()
    {
        var w = await NewAsync();
        // The father's own population is kept; use a one-mother request so only the population id is odd.
        var unknown = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), 987654), PedigreeCodes.InvalidInput);
        var other = await w.S.Db.Populations.AsNoTracking().FirstAsync(p => p.ProjectId == "p2");
        var foreign = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), other.Id), PedigreeCodes.InvalidInput);

        Assert.Equal(unknown.Message, foreign.Message);
        Assert.Equal(unknown.Field, foreign.Field);
    }

    // ---- keep ----

    [Fact]
    public async Task A_mother_that_is_not_kept_or_kept_elsewhere_gives_not_kept_with_the_ids_the_caller_sent()
    {
        var w = await NewAsync();
        await w.S.Selection.SetDecisionAsync(P, w.MotherPop, w.Mothers[1].PlantId, new SetDecisionRequest { Decision = "maybe" });

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Append(w.Fathers[1]), w.MotherPop), PedigreeCodes.NotKept, 409);

        Assert.Equal(new[] { w.Mothers[1].PlantId, w.Fathers[1].PlantId }, ex.PlantIds);
        Assert.Empty(await RowsAsync(w));
    }

    [Fact]
    public async Task A_father_that_is_not_kept_in_his_own_population_gives_not_kept_including_him()
    {
        var w = await NewAsync();
        await w.S.Selection.SetDecisionAsync(P, w.FatherPop, w.Fathers[0].PlantId, new SetDecisionRequest { Decision = "discard" });

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop), PedigreeCodes.NotKept, 409);

        Assert.Equal(new[] { w.Fathers[0].PlantId }, ex.PlantIds);
        Assert.Equal(PedigreeFields.FatherPlantId, ex.Field);
        // Kept in another population does not count for him.
        await w.S.Selection.SetDecisionAsync(P, w.FatherPop, w.Fathers[0].PlantId, new SetDecisionRequest { Decision = "keep" });
        Assert.Single((await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop)).Pollinations);
    }

    [Fact]
    public async Task Ticked_mothers_are_checked_against_the_expected_population_only()
    {
        var w = await NewAsync();

        // The Cherry plants are kept, but in their own population, not the one the caller named.
        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Mothers[0], w.Fathers, w.MotherPop), PedigreeCodes.NotKept);
        Assert.Equal(w.Fathers.Select(f => f.PlantId), ex.PlantIds);
        // With the right population the reverse direction works: father is a Roma plant kept in his own population.
        var ok = await w.S.CrossBatchAsync(P, w.Mothers[0], w.Fathers, w.FatherPop);
        Assert.Equal(2, ok.Pollinations.Count);
    }

    // ---- repeat and reciprocal ----

    [Fact]
    public async Task A_x_B_then_B_x_A_alone_is_accepted_as_a_separate_cross()
    {
        var w = await NewAsync();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop);

        var back = await w.S.CrossBatchAsync(P, w.Mothers[0], w.Fathers.Take(1), w.FatherPop);

        Assert.Equal(w.Fathers[0].PlantId, back.Pollinations[0].Mother!.PlantId);
        Assert.Equal(2, (await RowsAsync(w)).Count);
    }

    [Fact]
    public async Task The_same_directional_pair_again_is_already_crossed_with_pairs_and_allow_repeat_records_it()
    {
        var w = await NewAsync();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, on: new DateOnly(2026, 5, 1));
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop, repeat: true, on: new DateOnly(2026, 5, 9));

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop), PedigreeCodes.AlreadyCrossed, 409);

        Assert.Equal("3 crosses were already recorded.", ex.Message);
        Assert.Equal(3, ex.Pairs!.Count);
        var first = ex.Pairs[0];
        Assert.Equal(w.Mothers[0].PlantId, first.MotherPlantId);
        Assert.Equal(w.Mothers[0].Tag, first.MotherTag);
        Assert.Equal(w.Fathers[0].Tag, first.FatherTag);
        Assert.Equal(new DateOnly(2026, 5, 9), first.LastPollinatedOn);
        Assert.Equal(2, first.Times);
        Assert.Equal(1, ex.Pairs[1].Times);
        Assert.Equal(4, (await RowsAsync(w)).Count);

        var again = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, repeat: true);
        Assert.Equal(3, again.Pollinations.Count);
    }

    [Fact]
    public async Task With_also_reverse_an_existing_B_x_A_is_flagged_but_it_does_not_flag_a_forward_only_request()
    {
        var w = await NewAsync();
        await w.S.CrossBatchAsync(P, w.Mothers[0], w.Fathers.Take(1), w.FatherPop);   // Roma0 x Cherry0 recorded: father Roma0 onto mother Cherry0

        // Forward only: Cherry0 as father onto Roma0 is the other direction, so it is accepted.
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop);

        var again = Guid.NewGuid();
        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop, reverse: true, batchId: again), PedigreeCodes.AlreadyCrossed);
        Assert.Equal(2, ex.Pairs!.Count);   // forward Roma0 x Cherry0 and reverse Cherry0 x Roma0 (the first recorded one)
        Assert.Equal(2, (await RowsAsync(w)).Count);

        // The refused request id is still free: allowing the repeat with it works.
        Assert.Equal(4, (await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop, reverse: true, repeat: true, batchId: again)).Pollinations.Count);
    }

    [Fact]
    public async Task A_409_not_kept_leaves_the_client_batch_id_reusable()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        await w.S.Selection.SetDecisionAsync(P, w.MotherPop, w.Mothers[0].PlantId, new SetDecisionRequest { Decision = "maybe" });
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: id), PedigreeCodes.NotKept);
        await w.S.Selection.SetDecisionAsync(P, w.MotherPop, w.Mothers[0].PlantId, new SetDecisionRequest { Decision = "keep" });

        var ok = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: id);

        Assert.False(ok.Replayed);
        Assert.Equal(3, ok.Pollinations.Count);
    }

    [Fact]
    public async Task The_already_crossed_pairs_are_capped_at_50_with_the_total_in_the_message_and_hold_only_this_project()
    {
        var w = await NewAsync(mothers: 60);
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop);

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop), PedigreeCodes.AlreadyCrossed);

        Assert.Equal(50, ex.Pairs!.Count);
        Assert.Equal("60 crosses were already recorded.", ex.Message);
        Assert.All(ex.Pairs, p => Assert.Contains(p.MotherPlantId, w.Mothers.Select(m => m.PlantId)));
    }

    [Fact]
    public async Task Another_users_recorded_pair_never_shows_up_in_an_already_crossed_answer()
    {
        var w = await NewAsync();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop);
        // User 2's own world, with the same shape.
        await w.S.ProjectAsync("u3", "p9");
        var a = await w.S.FounderAsync("p9");
        var b = await w.S.FounderAsync("p9");
        var f1 = await w.S.CrossAsync("p9", a, b, "Own", count: 2);
        await w.S.KeepAsync("p9", f1.Plants[0].PopulationId, f1.Plants.ToArray());
        var mine = await w.S.CrossBatchAsync("p9", f1.Plants[0], f1.Plants.Skip(1), f1.Plants[0].PopulationId);
        Assert.Single(mine.Pollinations);

        var ex = await TestServices.Rejects(() => w.S.CrossBatchAsync("p9", f1.Plants[0], f1.Plants.Skip(1), f1.Plants[0].PopulationId), PedigreeCodes.AlreadyCrossed);
        Assert.Single(ex.Pairs!);
        Assert.Equal(f1.Plants[1].PlantId, ex.Pairs![0].MotherPlantId);
        // And foreign ids from p1 are just not found there.
        await TestServices.Rejects(() => w.S.CrossBatchAsync("p9", w.Fathers[0], f1.Plants.Skip(1), f1.Plants[0].PopulationId), PedigreeCodes.ParentNotFound);
    }

    // ---- replay ----

    [Fact]
    public async Task A_retry_replays_the_same_rows_even_after_the_plants_stop_being_kept()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        var first = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true, batchId: id);
        await w.S.Selection.SetDecisionAsync(P, w.MotherPop, w.Mothers[0].PlantId, new SetDecisionRequest { Decision = "discard" });

        var replay = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true, batchId: id);

        Assert.True(replay.Replayed);
        Assert.Equal(first.Pollinations.Select(p => p.Id), replay.Pollinations.Select(p => p.Id));
        Assert.Equal(6, (await RowsAsync(w)).Count);
    }

    [Fact]
    public async Task The_replay_matrix_every_changed_request_with_a_used_id_is_batch_mismatch()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: id, on: new DateOnly(2026, 5, 1));

        // different set, different father, reverse flipped on, different date
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop, batchId: id), PedigreeCodes.BatchMismatch, 409);
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[1], w.Mothers, w.MotherPop, batchId: id), PedigreeCodes.BatchMismatch, 409);
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true, batchId: id), PedigreeCodes.BatchMismatch, 409);
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: id, on: new DateOnly(2026, 5, 2)), PedigreeCodes.BatchMismatch, 409);
        // the same mothers with a father that is one of them is refused before this (self_cross); the same count, other mothers:
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Skip(1).Concat(new[] { w.Fathers[1] }), w.MotherPop, batchId: id), PedigreeCodes.BatchMismatch, 409);
        Assert.Equal(3, (await RowsAsync(w)).Count);

        // reverse batch, then the request without reverse
        var rid = Guid.NewGuid();
        await w.S.CrossBatchAsync(P, w.Fathers[1], w.Mothers, w.MotherPop, reverse: true, batchId: rid);
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[1], w.Mothers, w.MotherPop, batchId: rid), PedigreeCodes.BatchMismatch, 409);
    }

    [Fact]
    public async Task A_self_batch_id_used_for_a_cross_and_a_cross_id_used_for_a_self_are_both_batch_mismatch()
    {
        var w = await NewAsync();
        var selfId = Guid.NewGuid();
        await w.S.SelfAsync(P, w.MotherPop, w.Mothers.Take(2), selfId);
        var crossId = Guid.NewGuid();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop, batchId: crossId);

        // self id into cross, with and without reverse
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop, batchId: selfId), PedigreeCodes.BatchMismatch, 409);
        await TestServices.Rejects(() => w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(1), w.MotherPop, reverse: true, batchId: selfId), PedigreeCodes.BatchMismatch, 409);
        // cross id into self, same mothers
        await TestServices.Rejects(() => w.S.SelfAsync(P, w.MotherPop, w.Mothers.Take(2), crossId), PedigreeCodes.BatchMismatch, 409);
        Assert.Equal(4, (await RowsAsync(w)).Count);
    }

    [Fact]
    public async Task A_batch_id_from_another_project_is_not_a_replay_and_leaks_nothing()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, batchId: id);
        await w.S.ProjectAsync("u3", "p9");
        var a = await w.S.FounderAsync("p9");
        var b = await w.S.FounderAsync("p9");
        var f1 = await w.S.CrossAsync("p9", a, b, "Own", count: 2);
        await w.S.KeepAsync("p9", f1.Plants[0].PopulationId, f1.Plants.ToArray());

        var mine = await w.S.CrossBatchAsync("p9", f1.Plants[0], f1.Plants.Skip(1), f1.Plants[0].PopulationId, batchId: id);

        Assert.False(mine.Replayed);
        Assert.Equal(f1.Plants[1].PlantId, mine.Pollinations.Single().Mother!.PlantId);
    }

    // ---- preview ----

    [Fact]
    public async Task Preview_equals_what_Inventory_shows_after_saving_and_a_reciprocal_gets_a_different_new_line()
    {
        var w = await NewAsync();
        var preview = await w.S.Pollinations.CrossPreviewAsync(P, new CrossPreviewRequest
        {
            FatherPlantId = w.Fathers[0].PlantId, MotherPlantIds = w.Mothers.Select(m => m.PlantId).ToList(), AlsoReverse = true,
        });

        Assert.Equal(6, preview.Items.Count);
        Assert.Equal(w.Mothers.Select(m => m.PlantId), preview.Items.Take(3).Select(i => i.MotherPlantId));
        Assert.All(preview.Items.Take(3), i => Assert.Equal("forward", i.Direction));
        Assert.All(preview.Items.Skip(3), i => Assert.Equal("reverse", i.Direction));
        Assert.All(preview.Items, i => Assert.True(i.Becomes.StartsNewLine));
        Assert.NotEqual(preview.Items[0].Becomes.LineName, preview.Items[3].Becomes.LineName);

        var saved = await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers, w.MotherPop, reverse: true);
        var lots = new List<SeedLotDto>();
        foreach (var po in saved.Pollinations) lots.Add((await w.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { SeedCount = 3 }))!);
        for (var i = 0; i < 6; i++)
        {
            Assert.Equal(preview.Items[i].Becomes.LineName, lots[i].Becomes!.LineName);
            Assert.Equal(preview.Items[i].Becomes.Label, lots[i].Becomes!.Label);
            Assert.Equal(preview.Items[i].Becomes.StartsNewLine, lots[i].Becomes!.StartsNewLine);
        }
    }

    [Fact]
    public async Task Preview_refuses_a_plant_that_is_also_a_mother_and_hides_foreign_ids_like_unknown_ones()
    {
        var w = await NewAsync();
        await TestServices.Rejects(() => w.S.Pollinations.CrossPreviewAsync(P, new CrossPreviewRequest
            { FatherPlantId = w.Mothers[0].PlantId, MotherPlantIds = w.Mothers.Select(m => m.PlantId).ToList() }), PedigreeCodes.SelfCross);
        foreach (var bad in new[] { w.Foreign.PlantId, w.OtherOwn.PlantId, "nope" })
        {
            var f = await TestServices.Rejects(() => w.S.Pollinations.CrossPreviewAsync(P, new CrossPreviewRequest
                { FatherPlantId = bad, MotherPlantIds = new() { w.Mothers[0].PlantId } }), PedigreeCodes.ParentNotFound, 400);
            Assert.Equal($"There is no plant {bad} in this project.", f.Message);
            var m = await TestServices.Rejects(() => w.S.Pollinations.CrossPreviewAsync(P, new CrossPreviewRequest
                { FatherPlantId = w.Fathers[0].PlantId, MotherPlantIds = new() { bad } }), PedigreeCodes.ParentNotFound, 400);
            Assert.Equal("motherPlantIds", m.Field);
        }
        await TestServices.Rejects(() => w.S.Pollinations.CrossPreviewAsync(P, new CrossPreviewRequest
            { FatherPlantId = w.Fathers[0].PlantId, MotherPlantIds = new() }), PedigreeCodes.InvalidInput);
        Assert.Empty(await RowsAsync(w));
    }

    // ---- placement and sowing of crossed seed ----

    private static async Task<SeedLotDto> LotAsync(World w, PlantDto father, PlantDto mother, int motherPop, int seeds = 30)
    {
        var batch = await w.S.CrossBatchAsync(P, father, new[] { mother }, motherPop, repeat: true, on: new DateOnly(2026, 5, 1));
        return (await w.S.Pollinations.AddLotAsync(P, batch.Pollinations[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = seeds }))!;
    }

    [Fact]
    public async Task Founder_x_founder_cross_becomes_a_new_line_F1_with_the_parents_kept_and_the_reverse_gets_its_own_line()
    {
        var w = await NewAsync();
        var e = await w.S.FounderAsync(P);
        var f = await w.S.FounderAsync(P);
        await w.S.KeepAsync(P, e.PopulationId, e, f);

        var forward = await LotAsync(w, f, e, e.PopulationId);
        var backward = await LotAsync(w, e, f, f.PopulationId);

        Assert.True(forward.Becomes!.StartsNewLine);
        Assert.Equal("F1", forward.Becomes.Label);
        Assert.True(backward.Becomes!.StartsNewLine);
        Assert.NotEqual(forward.Becomes.LineName, backward.Becomes.LineName);

        var plan = TestServices.SowRequest((forward.LotId!.Value, 4), (backward.LotId!.Value, 3));
        var preview = await w.S.Sowings.PreviewAsync(P, plan);
        var sown = await w.S.Sowings.SowAsync(P, plan);

        Assert.Equal(2, preview.Groups.Count(g => g.StartsNewLine));
        Assert.Equal(2, sown.Populations.Count);
        Assert.All(sown.Populations, p => Assert.Equal("F1", p.Label));
        Assert.Equal(2, sown.Populations.Select(p => p.LineId).Distinct().Count());
        Assert.Equal(preview.Groups.Select(g => (g.LineName, g.Label)).OrderBy(x => x.LineName), sown.Populations.Select(p => (p.LineName, p.Label)).OrderBy(x => x.LineName));
        Assert.Equal(7, await w.S.Db.ProjectItems.CountAsync(i => i.SowingItemId != null));
    }

    [Fact]
    public async Task A_second_sowing_of_the_same_direction_joins_the_line_the_first_one_made()
    {
        var w = await NewAsync();
        var first = await LotAsync(w, w.Fathers[0], w.Mothers[0], w.MotherPop);
        var second = await LotAsync(w, w.Fathers[0], w.Mothers[1], w.MotherPop);
        Assert.True(second.Becomes!.StartsNewLine);

        var sown = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((first.LotId!.Value, 2)));
        var after = await w.S.SeedLots.GetAsync(P, second.LotId!.Value);

        Assert.False(after!.Becomes!.StartsNewLine);
        Assert.Equal(sown.Populations[0].LineName, after.Becomes.LineName);
        Assert.Equal("F1", after.Becomes.Label);
    }

    [Fact]
    public async Task Different_lines_become_a_new_line_F1_and_the_same_line_different_generations_is_the_next_one()
    {
        var w = await NewAsync();
        var lines = await LotAsync(w, w.Fathers[0], w.Mothers[0], w.MotherPop);
        Assert.True(lines.Becomes!.StartsNewLine);
        Assert.Equal("F1", lines.Becomes.Label);

        // Roma F1 plant selfed and sown makes an S2 population in Roma; keep one of its plants.
        var selfed = await w.S.SelfAsync(P, w.MotherPop, new[] { w.Mothers[1] }, on: new DateOnly(2026, 5, 1));
        var selfLot = await w.S.Pollinations.AddLotAsync(P, selfed.Pollinations[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = 10 });
        var sown = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((selfLot!.LotId!.Value, 2)));
        var s2pop = sown.Populations[0].Id;
        var s2plant = await w.S.Db.ProjectItems.AsNoTracking().Where(i => i.PopulationId == s2pop).OrderBy(i => i.Tag).FirstAsync();
        await w.S.Selection.SetDecisionAsync(P, s2pop, s2plant.PlantId, new SetDecisionRequest { Decision = "keep" });

        // Roma F1 (mother) x Roma S2 (father): the same line, so the next generation of that line.
        var batch = await w.S.Pollinations.CrossBatchAsync(P, new CrossBatchRequest
        {
            FatherPlantId = s2plant.PlantId, MotherPlantIds = new() { w.Mothers[0].PlantId }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.MotherPop,
            PollinatedOn = new DateOnly(2026, 5, 3),
        });
        var lot = await w.S.Pollinations.AddLotAsync(P, batch.Pollinations[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 2), SeedCount = 10 });

        Assert.False(lot!.Becomes!.StartsNewLine);
        Assert.Equal("Roma", lot.Becomes.LineName);
        Assert.Equal(3, lot.Becomes.Generation);

        var plan = TestServices.SowRequest((lot.LotId!.Value, 2));
        var preview = await w.S.Sowings.PreviewAsync(P, plan);
        var result = await w.S.Sowings.SowAsync(P, plan);
        Assert.Equal(preview.Groups[0].Label, result.Populations[0].Label);
        Assert.Equal("Roma", result.Populations[0].LineName);
        Assert.Equal(3, result.Populations[0].Generation);
    }

    // ---- father candidates ----

    [Fact]
    public async Task Father_candidates_cross_populations_exclude_maybe_and_discard_and_never_show_other_projects()
    {
        var w = await NewAsync();
        await w.S.Selection.SetDecisionAsync(P, w.MotherPop, w.Mothers[2].PlantId, new SetDecisionRequest { Decision = "maybe" });
        await w.S.Selection.SetDecisionAsync(P, w.FatherPop, w.Fathers[1].PlantId, new SetDecisionRequest { Decision = "discard" });
        await w.S.KeepAsync("p2", w.Foreign.PopulationId, w.Foreign);

        var page = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery());

        var ids = page.Items.Select(i => i.PlantId).ToList();
        Assert.Equal(3, page.TotalCount);
        Assert.Contains(w.Mothers[0].PlantId, ids);
        Assert.Contains(w.Fathers[0].PlantId, ids);
        Assert.DoesNotContain(w.Mothers[2].PlantId, ids);
        Assert.DoesNotContain(w.Fathers[1].PlantId, ids);
        Assert.DoesNotContain(w.Foreign.PlantId, ids);
        var cherry = page.Items.Single(i => i.PlantId == w.Fathers[0].PlantId);
        Assert.Equal("Cherry", cherry.LineName);
        Assert.Equal("F1", cherry.Label);
        Assert.Equal(w.FatherPop, cherry.PopulationId);
        Assert.False(string.IsNullOrEmpty(cherry.PopulationName));
        Assert.Equal(0, cherry.CrossedAsFatherCount);

        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop);
        var again = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery());
        Assert.Equal(2, again.Items.Single(i => i.PlantId == w.Fathers[0].PlantId).CrossedAsFatherCount);
    }

    [Fact]
    public async Task Father_candidates_filter_by_population_search_and_page_and_a_foreign_filter_is_an_empty_page()
    {
        var w = await NewAsync();

        var byPop = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { PopulationId = w.FatherPop });
        Assert.Equal(2, byPop.TotalCount);
        Assert.All(byPop.Items, i => Assert.Equal(w.FatherPop, i.PopulationId));

        var q = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { Q = w.Fathers[0].Tag.ToLowerInvariant() });
        Assert.Contains(q.Items, i => i.PlantId == w.Fathers[0].PlantId);
        Assert.DoesNotContain(q.Items, i => i.PlantId == w.Mothers[0].PlantId);

        var paged = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { Page = 2, PageSize = 2 });
        Assert.Equal(5, paged.TotalCount);
        Assert.Equal(2, paged.Items.Count);
        var clamped = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { PageSize = 10_000 });
        Assert.Equal(100, clamped.PageSize);

        await w.S.KeepAsync("p2", w.Foreign.PopulationId, w.Foreign);
        var foreign = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { PopulationId = w.Foreign.PopulationId });
        Assert.Empty(foreign.Items);
        Assert.Equal(0, foreign.TotalCount);
        Assert.Empty((await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { PopulationId = 987654 })).Items);
    }

    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("\\")]
    public async Task Father_candidate_search_matches_wildcard_characters_literally(string q)
    {
        var w = await NewAsync();

        var page = await w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { Q = q });

        Assert.Empty(page.Items);
        await TestServices.Rejects(() => w.S.Pollinations.GetFatherCandidatesAsync(P, new FatherCandidateQuery { Q = new string('x', 101) }), PedigreeCodes.QueryTooLong);
    }

    // ---- kept counts ----

    [Fact]
    public async Task Kept_plants_carry_crossed_counts_for_mother_and_father_and_a_plant_can_be_selfed_and_crossed()
    {
        var w = await NewAsync();
        await w.S.CrossBatchAsync(P, w.Fathers[0], w.Mothers.Take(2), w.MotherPop);
        await w.S.CrossBatchAsync(P, w.Mothers[0], w.Fathers.Take(1), w.FatherPop);
        await w.S.SelfAsync(P, w.MotherPop, new[] { w.Mothers[0] });

        var roma = (await w.S.Selection.GetKeptPlantsAsync(P, w.MotherPop)).ToDictionary(k => k.PlantId);
        var cherry = (await w.S.Selection.GetKeptPlantsAsync(P, w.FatherPop)).ToDictionary(k => k.PlantId);

        Assert.Equal(1, roma[w.Mothers[0].PlantId].CrossedAsMotherCount);
        Assert.Equal(1, roma[w.Mothers[0].PlantId].CrossedAsFatherCount);
        Assert.Equal(1, roma[w.Mothers[0].PlantId].SelfedCount);
        Assert.Equal(1, roma[w.Mothers[1].PlantId].CrossedAsMotherCount);
        Assert.Equal(0, roma[w.Mothers[2].PlantId].CrossedAsMotherCount);
        Assert.Equal(2, cherry[w.Fathers[0].PlantId].CrossedAsFatherCount);
        Assert.Equal(1, cherry[w.Fathers[0].PlantId].CrossedAsMotherCount);
        Assert.Equal(0, cherry[w.Fathers[1].PlantId].CrossedAsFatherCount);
    }
}
