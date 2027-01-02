using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace SeedsBank.Server.Services.Ai;

public static class AiExtensions
{
    // Section "Ai": validated at startup. With AI off (the default) only the Disabled client exists: no HttpClient,
    // no network, nothing else in the app depends on AI. An unreachable provider never stops the API (no startup call).
    public static IServiceCollection AddAi(this IServiceCollection services, IConfiguration configuration, bool isDevelopment)
    {
        services.AddOptions<AiOptions>()
            .Bind(configuration.GetSection(AiOptions.SectionName))
            .ValidateDataAnnotations()
            .ValidateOnStart();
        services.AddSingleton<IValidateOptions<AiOptions>>(new AiOptionsValidator(allowFake: isDevelopment));
        services.TryAddSingleton(TimeProvider.System);

        services.AddSingleton<IAiVisionClient>(sp =>
        {
            var o = sp.GetRequiredService<IOptions<AiOptions>>().Value;
            if (!o.Enabled) return new DisabledAiVisionClient();
            if (string.Equals(o.Provider, AiOptions.ProviderFake, StringComparison.OrdinalIgnoreCase)) return new FakeAiVisionClient();

            var handler = OllamaVisionClient.CreateHandler(o);
            return new OllamaVisionClient(
                OllamaVisionClient.CreateHttpClient(o, handler), o,
                sp.GetRequiredService<TimeProvider>(), sp.GetRequiredService<ILogger<OllamaVisionClient>>());
        });
        services.AddScoped<IAiConsentService, AiConsentService>();
        services.AddScoped<IAiStatusService, AiStatusService>();
        services.AddScoped<IAiRunService, AiRunService>();
        services.AddScoped<AiRunProcessor>();
        services.AddScoped<AiRunNotifier>();
        // The queue worker exists only when AI is on; with AI off nothing runs in the background.
        if (configuration.GetSection(AiOptions.SectionName).GetValue<bool>("Enabled"))
        {
            services.AddHostedService<AiRunWorker>();
        }
        return services;
    }
}
