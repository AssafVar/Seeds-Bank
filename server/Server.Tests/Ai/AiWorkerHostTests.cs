using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S3: the hosted worker around the processor. Registered only when AI is on; the loop runs queued plants and
// never lets an exception out.
public class AiWorkerHostTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.ToDictionary(v => v.Key, v => v.Value)).Build();

    private static IEnumerable<Type?> Hosted(IConfiguration config)
    {
        var services = new ServiceCollection().AddLogging();
        services.AddAi(config, isDevelopment: true);
        return services.Where(d => d.ServiceType == typeof(IHostedService)).Select(d => d.ImplementationType).ToList();
    }

    [Fact]
    public void With_AI_off_no_worker_is_registered_and_with_AI_on_exactly_one_is()
    {
        Assert.Empty(Hosted(Config()));
        Assert.Empty(Hosted(Config(("Ai:Enabled", "false"), ("Ai:BaseUrl", "http://localhost:11435"))));
        Assert.Equal([typeof(AiRunWorker)], Hosted(Config(("Ai:Enabled", "true"), ("Ai:BaseUrl", "http://localhost:11435"))));
        Assert.Equal([typeof(AiRunWorker)], Hosted(Config(("Ai:Enabled", "true"), ("Ai:Provider", "fake"))));
    }

    [Fact]
    public void The_run_service_and_the_processor_are_scoped_services()
    {
        var services = new ServiceCollection().AddLogging();
        services.AddAi(Config(), isDevelopment: false);

        Assert.Equal(ServiceLifetime.Scoped, services.Single(d => d.ServiceType == typeof(IAiRunService)).Lifetime);
        Assert.Equal(ServiceLifetime.Scoped, services.Single(d => d.ServiceType == typeof(AiRunProcessor)).Lifetime);
    }

    [Fact]
    public async Task The_loop_finishes_queued_plants_by_itself_and_retries_after_a_provider_that_threw()
    {
        var name = Guid.NewGuid().ToString();
        var dbOptions = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).Options;
        var w = await AiWorld.NewAsync(o => o.PollSeconds = 1, db: new AppDbContext(dbOptions));
        var run = (await w.StartAsync())!;

        var services = new ServiceCollection().AddLogging();
        services.AddSingleton(dbOptions);
        services.AddScoped<AppDbContext>(sp => new AppDbContext(sp.GetRequiredService<DbContextOptions<AppDbContext>>()));
        services.AddSingleton(Microsoft.Extensions.Options.Options.Create(w.Options));
        services.AddSingleton(Microsoft.Extensions.Options.Options.Create(new PhotoOptions()));
        services.AddSingleton<TimeProvider>(w.Clock);
        services.AddSingleton<IAiVisionClient>(w.Client);
        services.AddSingleton<IFileStorage>(w.S.Storage);
        services.AddSingleton<IPlantImageProcessor, SkiaPlantImageProcessor>();
        services.AddScoped<IAiConsentService, AiConsentService>();
        services.AddScoped<AiRunProcessor>();
        services.AddSingleton<AiRunWorker>();
        await using var provider = services.BuildServiceProvider();

        // The first provider call throws (a failed attempt, not a crash); the loop goes on and the item is retried.
        var n = 0;
        w.Client.Handler = (call, _) => ++n == 1
            ? throw new InvalidOperationException("boom")
            : Task.FromResult(AiCallResult.Ok(ScriptedAiClient.Answer(call)));

        var worker = provider.GetRequiredService<AiRunWorker>();
        await worker.StartAsync(default);
        try
        {
            AiRun? stored = null;
            for (var i = 0; i < 100 && stored?.Status != AiRunStatuses.Done; i++)
            {
                await Task.Delay(100);
                await using var read = new AppDbContext(dbOptions);
                stored = await read.AiRuns.AsNoTracking().SingleAsync(r => r.Id == run.Id);
            }
            Assert.Equal(AiRunStatuses.Done, stored!.Status);
        }
        finally
        {
            await worker.StopAsync(default);
        }

        await using var check = new AppDbContext(dbOptions);
        Assert.Equal(2, await check.PlantObservations.CountAsync());
        Assert.Equal(2, w.Client.Calls.Count);
    }

    [Fact]
    public async Task A_worker_with_AI_off_does_nothing_and_stops_cleanly()
    {
        var dbOptions = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var services = new ServiceCollection().AddLogging();
        services.AddSingleton(dbOptions);
        services.AddSingleton(Microsoft.Extensions.Options.Options.Create(new AiOptions { Enabled = false }));
        await using var provider = services.BuildServiceProvider();
        var worker = new AiRunWorker(provider.GetRequiredService<IServiceScopeFactory>(), provider.GetRequiredService<IOptions<AiOptions>>(),
            provider.GetRequiredService<ILogger<AiRunWorker>>());

        await worker.StartAsync(default);
        await worker.ExecuteTask!;
        await worker.StopAsync(default);
    }
}
