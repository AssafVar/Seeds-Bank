using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

public static class AiRunKinds
{
    public const string Propose = "propose";
    public const string Score = "score";
    public const string Plant = "plant";

    public static readonly string[] All = { Propose, Score, Plant };
}

public static class AiRunStatuses
{
    public const string Queued = "queued";
    public const string Running = "running";
    public const string WaitingForAi = "waiting_for_ai";
    public const string PausedCap = "paused_cap";
    public const string AwaitingApproval = "awaiting_approval";
    public const string Done = "done";
    public const string DoneWithErrors = "done_with_errors";
    public const string Cancelled = "cancelled";
    public const string Failed = "failed";
    public const string Approved = "approved";

    public static readonly string[] All =
        { Queued, Running, WaitingForAi, PausedCap, AwaitingApproval, Done, DoneWithErrors, Cancelled, Failed, Approved };

    // A run the worker may still pick work from (or is waiting to). Counts towards the one-active-run rule and the queue caps.
    public static readonly string[] Active = { Queued, Running, WaitingForAi, PausedCap };

    public static bool IsActive(string status) => Array.IndexOf(Active, status) >= 0;
}

public static class AiItemStatuses
{
    public const string Pending = "pending";
    public const string Running = "running";
    public const string Done = "done";
    public const string NoPhotos = "no_photos";
    public const string Failed = "failed";
    public const string SkippedConfirmed = "skipped_confirmed";
    // The item was running (or waiting) when its run was cancelled, consent was withdrawn or the result could not be written.
    public const string Cancelled = "cancelled";
    // Part of a big run that is not in the queue yet: the run covers every plant, but only as many wait for the AI at
    // once as the user's queue has room for. The worker releases held items (to pending) as room frees up. A held item
    // is never claimed and counts against no queue cap.
    public const string Held = "held";

    public static readonly string[] All = { Pending, Running, Done, NoPhotos, Failed, SkippedConfirmed, Cancelled, Held };
}

// Stable codes stored in ai_runs.error_code / ai_run_items.error_code. Never free text, never anything the model said.
public static class AiErrorCodes
{
    public const string Timeout = "timeout";
    public const string Empty = "empty";
    public const string Truncated = "truncated";
    public const string InvalidOutput = "invalid_output";
    public const string Interrupted = "interrupted";
    public const string WriteFailed = "write_failed";
    public const string StorageError = "storage_error";
    public const string PromptTooLarge = "prompt_too_large";
    public const string NoReadablePhotos = "no_readable_photos";
    public const string AiUnavailable = "ai_unavailable";
    public const string ConsentWithdrawn = "consent_withdrawn";
    // A proposal run that could describe fewer than two plants.
    public const string NotEnoughPlants = "not_enough_plants";
}

// One AI job: a single plant today ("plant"); a population proposal or scoring run later (step 9, S4).
[Table("ai_runs")]
public class AiRun
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    // Null for a single-plant run.
    [Column("population_id")]
    public int? PopulationId { get; set; }

    // The plant of a single-plant run (null for population runs). Lets the database refuse a second active run
    // for the same plant, whatever two racing requests do.
    [Column("plant_id")]
    [MaxLength(255)]
    public string? PlantId { get; set; }

    // The owner who started it; also the key of the daily cap.
    [Column("user_id")]
    public string UserId { get; set; } = null!;

    [Column("kind")]
    [MaxLength(10)]
    public string Kind { get; set; } = AiRunKinds.Plant;

    [Column("status")]
    [MaxLength(20)]
    public string Status { get; set; } = AiRunStatuses.Queued;

    // jsonb: the trait ids this run fills (a JSON array of numbers). Read and written through TraitIds.
    [Column("trait_ids")]
    public string TraitIdsJson { get; set; } = "[]";

    // jsonb: a propose run's draft traits (S4). Null otherwise.
    [Column("proposal")]
    public string? ProposalJson { get; set; }

    [Column("total_items")]
    public int TotalItems { get; set; }

    [Column("done_items")]
    public int DoneItems { get; set; }

    [Column("failed_items")]
    public int FailedItems { get; set; }

    [Column("skipped_items")]
    public int SkippedItems { get; set; }

    [Column("queued_at")]
    public DateTime QueuedAt { get; set; }

    [Column("started_at")]
    public DateTime? StartedAt { get; set; }

    [Column("finished_at")]
    public DateTime? FinishedAt { get; set; }

    // The cap reset or the provider back-off: the worker leaves the run alone until then.
    [Column("paused_until")]
    public DateTime? PausedUntil { get; set; }

    // When the provider first stopped answering in a row (cleared by the next answer). Drives the back-off and the
    // give-up after three hours.
    [Column("unavailable_since")]
    public DateTime? UnavailableSince { get; set; }

    [Column("cancel_requested")]
    public bool CancelRequested { get; set; }

    [Column("error_code")]
    [MaxLength(40)]
    public string? ErrorCode { get; set; }

    [Column("model")]
    [MaxLength(60)]
    public string? Model { get; set; }

    [Column("prompt_version")]
    public short PromptVersion { get; set; }

    [Column("notify_email")]
    public bool NotifyEmail { get; set; }

    // When the "it is ready" email of this run was handed to the email queue (or skipped for good, because consent was
    // withdrawn). Set once and never cleared, so a run never sends a second email, also after a retry.
    [Column("notified_at")]
    public DateTime? NotifiedAt { get; set; }

    // Proposal runs: how many times the text-only synthesis call has failed (it is retried like a plant, up to
    // Ai:MaxAttempts). Zero for every other run.
    [Column("synthesis_attempts")]
    public short SynthesisAttempts { get; set; }

    [NotMapped]
    public IReadOnlyList<int> TraitIds
    {
        get => System.Text.Json.JsonSerializer.Deserialize<List<int>>(TraitIdsJson) ?? [];
        set => TraitIdsJson = System.Text.Json.JsonSerializer.Serialize(value);
    }
}

// One plant of a run. No photo, prompt, model output or reason is ever stored here.
[Table("ai_run_items")]
public class AiRunItem
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("run_id")]
    public Guid RunId { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("plant_id")]
    [MaxLength(255)]
    public string PlantId { get; set; } = null!;

    [Column("status")]
    [MaxLength(20)]
    public string Status { get; set; } = AiItemStatuses.Pending;

    [Column("attempts")]
    public short Attempts { get; set; }

    [Column("lease_until")]
    public DateTime? LeaseUntil { get; set; }

    [Column("started_at")]
    public DateTime? StartedAt { get; set; }

    [Column("finished_at")]
    public DateTime? FinishedAt { get; set; }

    [Column("duration_ms")]
    public int? DurationMs { get; set; }

    [Column("error_code")]
    [MaxLength(40)]
    public string? ErrorCode { get; set; }

    // Proposal runs only: what the model said about this plant (fixed slots of short plain text, JSON), kept just
    // until the run's synthesis has written the proposal, then deleted. Never logged, never returned by any
    // endpoint, never part of a DTO.
    [Column("description")]
    [MaxLength(AiRunItem.MaxDescriptionLength)]
    public string? Description { get; set; }

    public const int MaxDescriptionLength = 2000;
}

// One call that reached the model (or was abandoned in flight), kept apart from runs and items on purpose: retry,
// cancel, restart and deleting a run or plant never touch it, so the "plants done + failed" budget of the day
// (R-S3-9) cannot be reset or dodged. It holds no photo, text or plant id.
public static class AiUsageOutcomes
{
    public const string Ok = "ok";
}

[Table("ai_usage_events")]
public class AiUsageEvent
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("user_id")]
    public string UserId { get; set; } = null!;

    [Column("at")]
    public DateTime At { get; set; }

    // "ok" or the failure the call ended with; never any content.
    [Column("outcome")]
    [MaxLength(20)]
    public string Outcome { get; set; } = "ok";
}
