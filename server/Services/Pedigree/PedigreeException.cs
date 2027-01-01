namespace SeedsBank.Server.Services.Pedigree;

// Stable machine codes for every pedigree error. The client maps on these as
// well as on the message text.
public static class PedigreeCodes
{
    public const string OneParent = "one_parent";
    public const string ParentsRequired = "parents_required";
    public const string ParentNotFound = "parent_not_found";
    public const string OwnParent = "own_parent";
    public const string DescendantParent = "descendant_parent";
    public const string PedigreeTooDeep = "pedigree_too_deep";
    public const string FounderNoParents = "founder_no_parents";
    public const string NoParentsFoundersOnly = "no_parents_founders_only";
    public const string LineNotFound = "line_not_found";
    public const string LineNotAllowed = "line_not_allowed";
    public const string LineConflict = "line_conflict";
    public const string FieldNotFound = "field_not_found";
    public const string PopulationNotFound = "population_not_found";
    public const string InvalidTag = "invalid_tag";
    public const string InvalidLineName = "invalid_line_name";
    public const string InvalidInput = "invalid_input";
    public const string QueryTooLong = "query_too_long";
    public const string QuotaExceeded = "quota_exceeded";
    public const string TagTaken = "tag_taken";
    public const string LineNameTaken = "line_name_taken";
    public const string HasChildren = "has_children";
    public const string VersionConflict = "version_conflict";

    // Added with the services (step 1, second batch).
    public const string WriteConflict = "write_conflict";
    public const string FoundersLine = "founders_line";
    public const string LineNotEmpty = "line_not_empty";
    public const string LineHasSuccessor = "line_has_successor";
    public const string PopulationNotEmpty = "population_not_empty";
    public const string PopulationExists = "population_exists";
    public const string ProjectIdTaken = "project_id_taken";

    // Traits and observations (step 2).
    public const string NameTaken = "name_taken";
    public const string TraitArchived = "trait_archived";
    public const string OptionInUse = "option_in_use";
    public const string HasObservations = "has_observations";
    public const string OutOfRange = "out_of_range";
    public const string InvalidOption = "invalid_option";
    public const string InvalidSource = "invalid_source";
    public const string FutureDate = "future_date";
    public const string TooManyTraits = "too_many_traits";

    // AI suggestions (step 9).
    public const string AiTraitType = "ai_trait_type";
    public const string AiUnavailable = "ai_unavailable";
    public const string AiConsentRequired = "ai_consent_required";
    public const string NoPhotos = "no_photos";
    public const string NoAiTraits = "no_ai_traits";
    public const string RunActive = "run_active";
    public const string QueueFull = "queue_full";
    public const string NothingToRetry = "nothing_to_retry";
    public const string NotAwaitingApproval = "not_awaiting_approval";
    public const string DailyProposeLimit = "daily_propose_limit";

    // Selection decisions (step 4).
    public const string PlantNotInPopulation = "plant_not_in_population";

    // Pollinations, seed lots and sowing (step 5).
    public const string AlreadySelfed = "already_selfed";
    public const string NotKept = "not_kept";
    public const string HasLots = "has_lots";
    public const string HasSowings = "has_sowings";
    public const string BelowSown = "below_sown";
    public const string LotNotCounted = "lot_not_counted";
    public const string OverSown = "over_sown";
    public const string UndoBlocked = "undo_blocked";
    public const string ParentRemoved = "parent_removed";
    public const string LotNotFound = "lot_not_found";
    public const string PollinationNotFound = "pollination_not_found";
    public const string AlreadyHarvested = "already_harvested";
    public const string BatchMismatch = "batch_mismatch";
    public const string SelfCross = "self_cross";
    public const string AlreadyCrossed = "already_crossed";

    // Plant photos (step 3).
    public const string InvalidImage = "invalid_image";
    public const string ImageTooLarge = "image_too_large";
    public const string ImageBusy = "image_busy";
    public const string FileTooLarge = "file_too_large";
    public const string UploadsDisabled = "uploads_disabled";
    public const string UploadInProgress = "upload_in_progress";
    public const string PhotoLimit = "photo_limit";
    public const string AccountPhotoLimit = "account_photo_limit";
    public const string PhotoIdConflict = "photo_id_conflict";
    public const string PlantNotFound = "plant_not_found";
    public const string TraitNotFound = "trait_not_found";

    // Replay-safe observations and the offline bundle (step 3, PR 3).
    public const string ClientIdConflict = "client_id_conflict";
}

// Which request field an error belongs to (the client puts the message under
// that input).
public static class PedigreeFields
{
    public const string Mother = "mother";
    public const string Father = "father";
    public const string Tag = "tag";
    public const string LineName = "lineName";
    public const string Line = "line";
    public const string FieldId = "fieldId";
    public const string PopulationId = "populationId";
    public const string PlantIds = "plantIds";
    public const string MotherPlantIds = "motherPlantIds";
    public const string FatherPlantId = "fatherPlantId";
}

// A rule violation with the response shape { message, field, code }. The
// message contains tags or ids the caller sent, so it must never be passed to
// a logger (log the Code, the project id and counts only).
public sealed class PedigreeException : Exception
{
    public PedigreeException(string? field, string code, string message, int statusCode = 400)
        : base(message)
    {
        Field = field;
        Code = code;
        StatusCode = statusCode;
    }

    // Sent as a Retry-After header when set (429 and 503 answers).
    public int? RetryAfterSeconds { get; init; }

    public string? Field { get; }
    public string Code { get; }
    public int StatusCode { get; }

    // Plant ids the error is about (already_selfed, not_kept). Only ids the
    // caller sent that resolved inside the caller's project; emitted as plantIds.
    public IReadOnlyList<string>? PlantIds { get; init; }

    // Pairs the error is about (already_crossed): plants of the caller's own
    // project, with their tags and the latest date; emitted as pairs.
    public IReadOnlyList<DTOs.RepeatedPairDto>? Pairs { get; init; }

    public static PedigreeException Conflict(string? field, string code, string message) =>
        new(field, code, message, 409);

    // Unknown and foreign ids must give byte-identical answers, so these use
    // fixed text and echo only what the caller sent.
    public static PedigreeException ParentNotFound(string field, string? sentId) =>
        new(field, PedigreeCodes.ParentNotFound, $"There is no plant {Echo(sentId)} in this project.");

    public static PedigreeException LotNotFound(string field) =>
        new(field, PedigreeCodes.LotNotFound, "There is no such seed lot in this project.");

    public static PedigreeException PollinationNotFound(string field) =>
        new(field, PedigreeCodes.PollinationNotFound, "There is no such pollination in this project.");

    public static PedigreeException LineNotFound() =>
        new(PedigreeFields.Line, PedigreeCodes.LineNotFound, "There is no such line in this project.");

    public static PedigreeException PopulationNotFound() =>
        new(PedigreeFields.PopulationId, PedigreeCodes.PopulationNotFound, "There is no such population in this project.");

    public static PedigreeException FieldNotFound() =>
        new(PedigreeFields.FieldId, PedigreeCodes.FieldNotFound, "There is no such field in this project.");

    // Caller-supplied text is cut so a huge id cannot bloat a response.
    private static string Echo(string? value)
    {
        var text = (value ?? string.Empty).Trim();
        return text.Length <= 64 ? text : text[..64];
    }
}
