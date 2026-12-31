using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.Hosting;

// Per-client-IP limits on the unauthenticated login and signup endpoints.
// Configured in the "RateLimiting" section; the defaults apply when it is absent.
// Validated at startup: a bad value stops the app instead of silently disabling a limit.
public class RateLimitOptions
{
    public const string SectionName = "RateLimiting";

    [Range(1, 10_000)]
    public int LoginPermitLimit { get; set; } = 10;

    [Range(1, 86_400)]
    public int LoginWindowSeconds { get; set; } = 60;

    [Range(1, 10_000)]
    public int SignupPermitLimit { get; set; } = 5;

    [Range(1, 86_400)]
    public int SignupWindowSeconds { get; set; } = 3600;

    // Per signed-in user, on the selection ranking and the bulk decision.
    [Range(1, 100_000)]
    public int SelectionPermitLimit { get; set; } = 120;

    [Range(1, 86_400)]
    public int SelectionWindowSeconds { get; set; } = 60;

    // A separate, looser budget per signed-in user for single decision PUT and DELETE.
    [Range(1, 100_000)]
    public int DecisionWritePermitLimit { get; set; } = 300;

    [Range(1, 86_400)]
    public int DecisionWriteWindowSeconds { get; set; } = 60;

    // Seeds (pollinations, lots, sowing), per signed-in user, two budgets. Heavy
    // calls (Mark selfed, bulk counts, later sow, sow preview and undo) and light
    // calls (every other write).
    [Range(1, 100_000)]
    public int SeedHeavyPermitLimit { get; set; } = 20;

    [Range(1, 86_400)]
    public int SeedHeavyWindowSeconds { get; set; } = 60;

    [Range(1, 100_000)]
    public int SeedLightPermitLimit { get; set; } = 120;

    [Range(1, 86_400)]
    public int SeedLightWindowSeconds { get; set; } = 60;

    // Plant photo uploads (each one is a decode and a re-encode), per signed-in user.
    [Range(1, 100_000)]
    public int PhotoUploadPermitLimit { get; set; } = 20;

    [Range(1, 86_400)]
    public int PhotoUploadWindowSeconds { get; set; } = 60;

    // Plant photo edit and delete, per signed-in user.
    [Range(1, 100_000)]
    public int PhotoWritePermitLimit { get; set; } = 60;

    [Range(1, 86_400)]
    public int PhotoWriteWindowSeconds { get; set; } = 60;

    // Photo links for a screenful of plants (and, later, the offline bundle), per signed-in user.
    [Range(1, 100_000)]
    public int OfflinePermitLimit { get; set; } = 300;

    [Range(1, 86_400)]
    public int OfflineWindowSeconds { get; set; } = 60;

    // AI routes (status now, more later), per signed-in user.
    [Range(1, 100_000)]
    public int AiPermitLimit { get; set; } = 30;

    [Range(1, 86_400)]
    public int AiWindowSeconds { get; set; } = 60;

    // Starting (or retrying) an AI run, per signed-in user: a tighter budget than the reads.
    [Range(1, 100_000)]
    public int AiStartPermitLimit { get; set; } = 10;

    [Range(1, 86_400)]
    public int AiStartWindowSeconds { get; set; } = 60;
}

// Per-account backoff for failed logins, on top of the per-IP limit. Section "LoginThrottle".
public class LoginThrottleOptions
{
    public const string SectionName = "LoginThrottle";

    // Failures within the window that trigger the backoff.
    [Range(1, 1_000)]
    public int MaxFailures { get; set; } = 5;

    [Range(1, 1_440)]
    public int WindowMinutes { get; set; } = 15;

    // How long the account's logins are refused after reaching MaxFailures (never permanent).
    [Range(1, 3_600)]
    public int BackoffSeconds { get; set; } = 60;

    // Upper bound on tracked emails, so memory stays bounded under a flood of random addresses.
    [Range(100, 1_000_000)]
    public int MaxTrackedAccounts { get; set; } = 10_000;
}
