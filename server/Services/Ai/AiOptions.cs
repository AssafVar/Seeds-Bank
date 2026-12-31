using System.ComponentModel.DataAnnotations;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace SeedsBank.Server.Services.Ai;

// Section "Ai". AI is OFF by default; nothing else in the app depends on it. Validated at startup (a bad value
// stops the app). ApiKey is deliberately not in appsettings.json: set Ai__ApiKey or a user secret.
public class AiOptions
{
    public const string SectionName = "Ai";
    public const string ProviderOllama = "ollama";
    public const string ProviderFake = "fake";

    public bool Enabled { get; set; }

    // "ollama" or "fake" (fake is refused outside Development).
    public string Provider { get; set; } = ProviderOllama;

    // Origin of the Ollama server, from configuration only. No path, user info, query or fragment.
    public string BaseUrl { get; set; } = "";

    // Never the thinking variant: it returns empty answers with a constrained format.
    public string Model { get; set; } = "qwen3-vl:4b-instruct";

    // Optional bearer token for a proxy in front of Ollama. Secrets only; never logged.
    public string? ApiKey { get; set; }

    // Extra host names that count as our own private network (docker service names, VPN names).
    public string[] PrivateHosts { get; set; } = [];

    // Optional operator-set text that is part of the consent id: change it when the privacy notice changes in a way
    // the version and host cannot show, and every user is asked again. Letters, digits and . _ : -, up to 64.
    public string? ConsentNoticeId { get; set; }

    [Range(1, 600)] public int PerPlantTimeoutSeconds { get; set; } = 600;
    [Range(1, 600)] public int ProposeTimeoutSeconds { get; set; } = 300;
    [Range(1, 60)] public int ConnectTimeoutSeconds { get; set; } = 5;

    public const int MaxNumCtx = 32768;
    public const int MaxNumPredict = 2048;

    [Range(512, MaxNumCtx)] public int NumCtx { get; set; } = 8192;
    [Range(16, MaxNumPredict)] public int NumPredict { get; set; } = 800;
    [Range(0, 64)] public int NumThread { get; set; }
    public string KeepAlive { get; set; } = "30m";

    [Range(256, 1024)] public int ImageLongEdge { get; set; } = 512;
    [Range(1, 8)] public int MaxPhotosPerPlant { get; set; } = 5;
    [Range(10, 95)] public int JpegQuality { get; set; } = 80;

    [Range(1, 50)] public int ProposeSampleSize { get; set; } = 12;
    [Range(1, 5)] public int MaxAttempts { get; set; } = 2;
    [Range(1, 100_000)] public int DailyScorePlantsPerUser { get; set; } = 50;
    [Range(1, 1_000)] public int DailyProposeRunsPerUser { get; set; } = 5;
    [Range(1, 100_000)] public int MaxQueuedPlants { get; set; } = 500;
    // One breeder cannot fill the queue: plants waiting for the AI per user, and single-plant runs waiting per user.
    [Range(1, 100_000)] public int MaxQueuedPlantsPerUser { get; set; } = 150;
    [Range(1, 1_000)] public int MaxQueuedPlantRunsPerUser { get; set; } = 20;
    [Range(1, 600)] public int PollSeconds { get; set; } = 5;
    [Range(1, 1_440)] public int ProviderRetryMaxMinutes { get; set; } = 15;

    // Largest Ollama answer we read (bytes). A bigger body is a bad response.
    public const int MaxResponseBytes = 256 * 1024;
}

// Rules the attributes cannot say. Run at startup through ValidateOnStart.
public sealed class AiOptionsValidator : IValidateOptions<AiOptions>
{
    private readonly bool _allowFake;

    // allowFake is true only in Development (so an unset ASPNETCORE_ENVIRONMENT, which means Production, refuses it).
    public AiOptionsValidator(bool allowFake) => _allowFake = allowFake;

    public ValidateOptionsResult Validate(string? name, AiOptions o)
    {
        var errors = new List<string>();

        var provider = o.Provider?.Trim().ToLowerInvariant();
        if (provider is not (AiOptions.ProviderOllama or AiOptions.ProviderFake))
        {
            errors.Add("Ai:Provider must be \"ollama\" or \"fake\".");
        }
        // Only an ENABLED fake is refused: AI off with a leftover "fake" in config must still start.
        if (o.Enabled && provider == AiOptions.ProviderFake && !_allowFake)
        {
            errors.Add("Ai:Provider=fake is only allowed in the Development environment.");
        }

        if (!Regex.IsMatch(o.KeepAlive ?? "", @"^(0|-?\d+[smh])\z"))
        {
            errors.Add("Ai:KeepAlive must be 0 or a number with s, m or h (for example 30m).");
        }

        var model = o.Model?.Trim() ?? "";
        if (model.Length is 0 or > 100 || !model.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or ':' or '/' or '-'))
        {
            errors.Add("Ai:Model must be a model name of letters, digits and . _ : / - (up to 100 characters).");
        }
        else if (model.Contains("thinking", StringComparison.OrdinalIgnoreCase))
        {
            errors.Add("Ai:Model must not be a thinking variant: it returns empty answers with a constrained format.");
        }

        if (!string.IsNullOrEmpty(o.ConsentNoticeId)
            && (o.ConsentNoticeId.Length > 64 || !o.ConsentNoticeId.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or ':' or '-')))
        {
            errors.Add("Ai:ConsentNoticeId must be at most 64 characters of letters, digits and . _ : -.");
        }

        if (o.PrivateHosts is null || o.PrivateHosts.Any(h => string.IsNullOrWhiteSpace(h) || h.Length > 253))
        {
            errors.Add("Ai:PrivateHosts must be a list of host names.");
        }

        var baseUrl = o.BaseUrl?.Trim() ?? "";
        Uri? parsedUrl = null;
        if (baseUrl.Length == 0)
        {
            if (o.Enabled && provider == AiOptions.ProviderOllama)
            {
                errors.Add("Ai:Enabled is true but Ai:BaseUrl is not set. Set it to the Ollama address (for example http://localhost:11435).");
            }
        }
        else
        {
            if (!AiHost.TryParseBaseUrl(baseUrl, out var uri, out var problem))
            {
                errors.Add($"Ai:BaseUrl {problem}");
            }
            else
            {
                parsedUrl = uri;
                if (!AiHost.IsTrustedTransport(uri))
                {
                    errors.Add("Ai:BaseUrl must use https, except for a loopback address (localhost, 127.0.0.1, ::1) or the compose service name \"ollama\". Ai:PrivateHosts does not allow http.");
                }
            }
        }

        if (!string.IsNullOrEmpty(o.ApiKey))
        {
            if (o.ApiKey.Length > 512 || o.ApiKey.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)))
            {
                errors.Add("Ai:ApiKey must be at most 512 characters with no spaces or control characters.");
            }
            // A token must not cross a network in clear text: https, or a literal loopback host.
            if (parsedUrl is not null && parsedUrl.Scheme != Uri.UriSchemeHttps && !AiHost.IsLoopback(parsedUrl))
            {
                errors.Add("Ai:ApiKey is only sent over https or to a loopback host.");
            }
        }

        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}

// Where the model runs decides what the privacy notice may say, so it decides the consent version.
public static class AiHost
{
    // The notice says "our own AI on our own server".
    public const int LocalConsentVersion = 1;
    // The notice names an outside provider. Raised automatically when the configured host is not ours.
    public const int OutsideConsentVersion = 2;

    public static bool TryParseBaseUrl(string value, out Uri uri, out string problem)
    {
        problem = "";
        uri = null!;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var parsed) || parsed.Scheme is not ("http" or "https"))
        {
            problem = "must be an absolute http(s) URL.";
            return false;
        }
        if (!string.IsNullOrEmpty(parsed.UserInfo) || !string.IsNullOrEmpty(parsed.Query) || !string.IsNullOrEmpty(parsed.Fragment)
            || parsed.AbsolutePath != "/")
        {
            problem = "must be only a scheme, host and port: no user info, path, query or fragment.";
            return false;
        }
        uri = parsed;
        return true;
    }

    // The compose service name of the bundled Ollama.
    public const string ComposeServiceName = "ollama";

    public static bool IsLoopback(Uri uri)
    {
        var host = uri.Host.Trim('[', ']');
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return true;
        return System.Net.IPAddress.TryParse(host, out var ip) && System.Net.IPAddress.IsLoopback(ip);
    }

    // May the link use plain http? Only loopback and the compose service name; everything else needs https.
    // Ai:PrivateHosts never relaxes this, and there is no "allow insecure" switch.
    public static bool IsTrustedTransport(Uri uri) =>
        uri.Scheme == Uri.UriSchemeHttps
        || IsLoopback(uri)
        || uri.Host.Equals(ComposeServiceName, StringComparison.OrdinalIgnoreCase);

    // May the privacy notice say "our own AI on our own server"? Loopback, the compose name, or a host the operator
    // lists in Ai:PrivateHosts (a statement that it is their own server). A private IP or other short name is not
    // assumed to be ours.
    public static bool IsLocalForConsent(Uri uri, IEnumerable<string> privateHosts)
    {
        var host = uri.Host.Trim('[', ']');
        return IsLoopback(uri)
            || host.Equals(ComposeServiceName, StringComparison.OrdinalIgnoreCase)
            || privateHosts.Any(h => string.Equals(h.Trim(), host, StringComparison.OrdinalIgnoreCase));
    }

    // The version a user must have agreed to. Derived from the configured host, so pointing BaseUrl at an outside
    // host makes every existing consent insufficient (R-S1-6).
    public static int RequiredConsentVersion(AiOptions o)
    {
        if (!string.Equals(o.Provider, AiOptions.ProviderOllama, StringComparison.OrdinalIgnoreCase)) return LocalConsentVersion;
        if (!AiHost.TryParseBaseUrl(o.BaseUrl?.Trim() ?? "", out var uri, out _)) return LocalConsentVersion;
        return IsLocalForConsent(uri, o.PrivateHosts ?? []) ? LocalConsentVersion : OutsideConsentVersion;
    }

    // The id a stored consent must match, on top of the version: a hash of what the notice depends on (the version,
    // the provider, the configured scheme/host/port, the Ai:PrivateHosts list, Ai:ConsentNoticeId). Switching to
    // another outside provider (same version 2, other host) or editing Ai:PrivateHosts changes it, so everyone is
    // asked again. Never sent to a client and never contains the host in clear (R-S1-8).
    public static string RequiredConsentId(AiOptions o)
    {
        var baseUrl = o.BaseUrl?.Trim() ?? "";
        var target = AiHost.TryParseBaseUrl(baseUrl, out var uri, out _)
            ? $"{uri.Scheme}://{uri.Host.ToLowerInvariant()}:{uri.Port}"
            : "";
        var privateHosts = string.Join(",", (o.PrivateHosts ?? []).Select(h => h.Trim().ToLowerInvariant()).Distinct().Order(StringComparer.Ordinal));
        var material = string.Join("|", "ai-consent", RequiredConsentVersion(o), (o.Provider ?? "").Trim().ToLowerInvariant(),
            target, privateHosts, o.ConsentNoticeId ?? "");
        return Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(material)))[..32].ToLowerInvariant();
    }
}
