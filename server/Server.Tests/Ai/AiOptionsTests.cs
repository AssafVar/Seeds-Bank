using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Tests.Ai;

// The "Ai" section is checked when the app starts (ValidateOnStart): a bad value stops it with a clear message.
public class AiOptionsTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.ToDictionary(v => v.Key, v => v.Value)).Build();

    private static ServiceProvider Provider(IConfiguration config, bool isDevelopment = false)
    {
        var services = new ServiceCollection().AddLogging().AddAi(config, isDevelopment);
        return services.BuildServiceProvider();
    }

    private static void Start(IConfiguration config, bool isDevelopment = false)
    {
        using var provider = Provider(config, isDevelopment);
        provider.GetRequiredService<IStartupValidator>().Validate();
    }

    [Fact]
    public void With_no_configuration_AI_is_off_and_the_app_starts_with_the_disabled_client()
    {
        using var provider = Provider(Config());
        provider.GetRequiredService<IStartupValidator>().Validate();

        Assert.False(provider.GetRequiredService<IOptions<AiOptions>>().Value.Enabled);
        Assert.IsType<DisabledAiVisionClient>(provider.GetRequiredService<IAiVisionClient>());
    }

    [Fact]
    public void The_shipped_appsettings_start_with_AI_off()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "appsettings.json");
        var config = new ConfigurationBuilder().AddJsonFile(path, optional: false).Build();

        Start(config);
        Assert.False(config.GetSection("Ai").Get<AiOptions>()!.Enabled);
    }

    [Fact]
    public void Enabled_without_a_base_url_stops_startup_with_a_clear_message()
    {
        var ex = Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Enabled", "true"))));
        Assert.Contains("Ai:BaseUrl", ex.Message);
    }

    [Fact]
    public void Enabled_with_a_local_base_url_builds_the_ollama_client()
    {
        using var provider = Provider(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "http://localhost:11435")));
        provider.GetRequiredService<IStartupValidator>().Validate();
        Assert.IsType<OllamaVisionClient>(provider.GetRequiredService<IAiVisionClient>());
    }

    [Theory]
    [InlineData("localhost:11435")]                       // no scheme
    [InlineData("ftp://localhost:11435")]
    [InlineData("http://user:pw@localhost:11435")]        // user info
    [InlineData("http://localhost:11435/api")]            // path
    [InlineData("http://localhost:11435/?x=1")]           // query
    [InlineData("http://localhost:11435/#frag")]          // fragment
    [InlineData("http://ai.example.com")]                 // outside host over plain http
    [InlineData("http://8.8.8.8:11434")]
    [InlineData("http://10.0.0.5:11434")]                 // a private IP is not trusted for plain http
    [InlineData("http://192.168.1.5:11434")]
    [InlineData("http://172.20.0.4:11434")]
    [InlineData("http://169.254.169.254")]                // link-local (cloud metadata) is never allowed
    [InlineData("http://gpu.corp.internal:11434")]
    [InlineData("http://ollama2:11434")]                  // only the exact compose name
    public void A_bad_base_url_is_rejected(string url)
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", url))));
    }

    [Theory]
    [InlineData("http://localhost:11435")]
    [InlineData("http://127.0.0.1:11435")]
    [InlineData("http://[::1]:11435")]
    [InlineData("http://ollama:11434")]                   // the compose service name
    [InlineData("https://ai.example.com")]
    [InlineData("https://10.0.0.5")]
    [InlineData("https://169.254.169.254")]               // https is a transport rule only; consent version covers trust
    public void Plain_http_only_for_loopback_and_the_compose_name_any_https_host_is_accepted(string url)
    {
        Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", url)));
    }

    [Fact]
    public void Listing_a_host_in_PrivateHosts_never_allows_plain_http()
    {
        Assert.Throws<OptionsValidationException>(() =>
            Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "http://gpu.corp.internal:11434"), ("Ai:PrivateHosts:0", "gpu.corp.internal"))));
        Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "https://gpu.corp.internal"), ("Ai:PrivateHosts:0", "gpu.corp.internal")));
    }

    [Theory]
    [InlineData("Ai:NumCtx", "100")]
    [InlineData("Ai:NumCtx", "999999")]
    [InlineData("Ai:NumPredict", "0")]
    [InlineData("Ai:NumPredict", "4096")]                 // above the 2048 cap
    [InlineData("Ai:KeepAlive", "forever")]
    [InlineData("Ai:KeepAlive", "30")]
    [InlineData("Ai:KeepAlive", "30m; rm")]
    [InlineData("Ai:KeepAlive", "")]
    [InlineData("Ai:PerPlantTimeoutSeconds", "0")]
    [InlineData("Ai:PerPlantTimeoutSeconds", "601")]
    [InlineData("Ai:ProposeTimeoutSeconds", "601")]
    [InlineData("Ai:ConnectTimeoutSeconds", "0")]
    [InlineData("Ai:MaxPhotosPerPlant", "9")]
    [InlineData("Ai:MaxPhotosPerPlant", "0")]
    [InlineData("Ai:ImageLongEdge", "255")]
    [InlineData("Ai:ImageLongEdge", "1025")]
    [InlineData("Ai:JpegQuality", "5")]
    [InlineData("Ai:DailyScorePlantsPerUser", "0")]
    [InlineData("Ai:DailyProposeRunsPerUser", "0")]
    [InlineData("Ai:MaxQueuedPlants", "0")]
    [InlineData("Ai:MaxAttempts", "0")]
    [InlineData("Ai:PollSeconds", "0")]
    public void A_value_out_of_range_stops_startup(string key, string value)
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config((key, value))));
    }

    [Theory]
    [InlineData("Ai:NumPredict", "2048")]
    [InlineData("Ai:KeepAlive", "0")]
    [InlineData("Ai:KeepAlive", "-1m")]
    [InlineData("Ai:KeepAlive", "90s")]
    [InlineData("Ai:KeepAlive", "2h")]
    [InlineData("Ai:PerPlantTimeoutSeconds", "600")]
    [InlineData("Ai:MaxPhotosPerPlant", "8")]
    [InlineData("Ai:ImageLongEdge", "256")]
    [InlineData("Ai:ImageLongEdge", "1024")]
    public void The_upper_bounds_themselves_are_allowed(string key, string value)
    {
        Start(Config((key, value)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("llama 3")]
    [InlineData("qwen3-vl:4b-thinking")]                  // never the thinking variant
    [InlineData("QWEN3-VL:30B-THINKING")]
    public void A_bad_or_thinking_model_name_is_rejected(string model)
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Model", model))));
    }

    [Fact]
    public void An_unknown_provider_is_rejected()
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Provider", "openai"))));
    }

    [Fact]
    public void The_fake_provider_is_refused_outside_Development_when_enabled()
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Enabled", "true"), ("Ai:Provider", "fake")), isDevelopment: false));
    }

    [Fact]
    public void A_fake_provider_left_in_config_with_AI_off_still_starts_outside_Development()
    {
        using var provider = Provider(Config(("Ai:Provider", "fake")), isDevelopment: false);
        provider.GetRequiredService<IStartupValidator>().Validate();
        Assert.IsType<DisabledAiVisionClient>(provider.GetRequiredService<IAiVisionClient>());
    }

    [Fact]
    public void The_fake_provider_works_in_Development()
    {
        using var provider = Provider(Config(("Ai:Enabled", "true"), ("Ai:Provider", "fake")), isDevelopment: true);
        provider.GetRequiredService<IStartupValidator>().Validate();
        Assert.IsType<FakeAiVisionClient>(provider.GetRequiredService<IAiVisionClient>());
    }

    [Fact]
    public void An_unset_environment_counts_as_Production_so_the_fake_is_refused()
    {
        // Program passes builder.Environment.IsDevelopment(); an unset ASPNETCORE_ENVIRONMENT is Production.
        var env = new HostBuilder().Build().Services.GetRequiredService<IHostEnvironment>();
        Assert.False(env.IsDevelopment());
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Enabled", "true"), ("Ai:Provider", "fake")), env.IsDevelopment()));
    }

    // R-S1-6: the consent version follows the host.
    [Theory]
    [InlineData("http://localhost:11435", 1)]
    [InlineData("http://127.0.0.1:11435", 1)]
    [InlineData("http://ollama:11434", 1)]
    [InlineData("https://10.0.0.5", 2)]                   // a private IP is not assumed to be ours
    [InlineData("https://ollama2", 2)]
    [InlineData("https://gpu.example.com", 2)]
    [InlineData("https://203.0.113.9", 2)]
    public void The_required_consent_version_is_derived_from_the_host(string url, int expected)
    {
        Assert.Equal(expected, AiHost.RequiredConsentVersion(new AiOptions { Enabled = true, BaseUrl = url }));
    }

    [Fact]
    public void Moving_the_provider_to_a_non_local_host_raises_the_version_so_existing_consent_is_not_enough()
    {
        var local = AiHost.RequiredConsentVersion(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435" });
        var outside = AiHost.RequiredConsentVersion(new AiOptions { Enabled = true, BaseUrl = "https://gpu.example.com" });
        Assert.True(outside > local);
        Assert.False(local >= outside);
        // Listing the host is the operator's statement that it is their own server (consent only, not transport).
        Assert.Equal(local, AiHost.RequiredConsentVersion(new AiOptions { BaseUrl = "https://gpu.corp.internal", PrivateHosts = ["gpu.corp.internal"] }));
    }

    [Fact]
    public void Transport_and_consent_are_separate_questions()
    {
        Assert.True(AiHost.IsTrustedTransport(new Uri("http://localhost:1")));
        Assert.True(AiHost.IsTrustedTransport(new Uri("http://[::1]:1")));
        Assert.True(AiHost.IsTrustedTransport(new Uri("http://ollama:11434")));
        Assert.False(AiHost.IsTrustedTransport(new Uri("http://10.0.0.5")));
        Assert.True(AiHost.IsTrustedTransport(new Uri("https://10.0.0.5")));
        Assert.False(AiHost.IsLocalForConsent(new Uri("https://10.0.0.5"), []));
        Assert.True(AiHost.IsLocalForConsent(new Uri("https://10.0.0.5"), ["10.0.0.5"]));
        Assert.False(AiHost.IsTrustedTransport(new Uri("http://169.254.169.254")));
    }

    [Theory]
    [InlineData("http://localhost:11435", "tok")]
    [InlineData("http://127.0.0.1:11435", "tok")]
    [InlineData("https://gpu.example.com", "tok")]
    public void An_api_key_is_allowed_over_https_or_to_a_literal_loopback_host(string url, string key)
    {
        Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", url), ("Ai:ApiKey", key)));
    }

    [Theory]
    [InlineData("http://ollama:11434", "tok")]            // http to a non-loopback host
    [InlineData("https://gpu.example.com", "has space")]
    [InlineData("https://gpu.example.com", "tab\tkey")]
    [InlineData("https://gpu.example.com", "new\nline")]
    public void An_api_key_over_plain_http_to_a_non_loopback_host_or_with_bad_characters_is_rejected(string url, string key)
    {
        Assert.Throws<OptionsValidationException>(() => Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", url), ("Ai:ApiKey", key))));
    }

    [Fact]
    public void An_api_key_over_512_characters_is_rejected_and_512_is_allowed()
    {
        Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "https://gpu.example.com"), ("Ai:ApiKey", new string('k', 512))));
        Assert.Throws<OptionsValidationException>(() =>
            Start(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "https://gpu.example.com"), ("Ai:ApiKey", new string('k', 513)))));
    }

    [Fact]
    public void The_api_key_is_read_from_configuration_and_is_not_in_appsettings()
    {
        var file = new ConfigurationBuilder().AddJsonFile(Path.Combine(AppContext.BaseDirectory, "appsettings.json")).Build();
        Assert.Null(file.GetSection("Ai").GetChildren().FirstOrDefault(c => c.Key == "ApiKey"));

        using var provider = Provider(Config(("Ai:ApiKey", "s3cret")));
        Assert.Equal("s3cret", provider.GetRequiredService<IOptions<AiOptions>>().Value.ApiKey);
    }
}
