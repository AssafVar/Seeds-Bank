using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Tests.Photos;

// The photo and storage-cleanup settings are checked when the app starts (ValidateOnStart), like the rate limits.
public class PhotoOptionsValidationTests
{
    private static IConfiguration Config(params (string Key, string Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.ToDictionary(v => v.Key, v => (string?)v.Value)).Build();

    private static async Task StartAsync(IConfiguration config)
    {
        var services = new ServiceCollection().AddLogging().AddPhotoOptions(config).AddStorageCleanup(config);
        services.AddSingleton<IFileStorage>(new FakeFileStorage());
        services.AddScoped<SeedsBank.Server.Data.AppDbContext>(_ => TestDbContextFactory.Create());
        await using var provider = services.BuildServiceProvider();
        // What ValidateOnStart runs when the host starts.
        provider.GetRequiredService<IStartupValidator>().Validate();
    }

    [Fact]
    public async Task The_defaults_start_and_uploads_are_on()
    {
        await StartAsync(Config());

        Assert.True(new PhotoOptions().UploadsEnabled);
        Assert.True(new StorageCleanupOptions().Enabled);
    }

    [Fact]
    public async Task Ops_can_switch_uploads_off_and_lower_the_limits()
    {
        await StartAsync(Config(("Photos:UploadsEnabled", "false"), ("Photos:MaxFileBytes", "1000000"), ("Photos:MaxPixels", "4000000"), ("Photos:TimeoutSeconds", "5")));
    }

    [Theory]
    [InlineData("Photos:MaxFileBytes", "9000000")]      // above the 8 MB the request cap is built on
    [InlineData("Photos:MaxFileBytes", "0")]
    [InlineData("Photos:MaxFileBytes", "-1")]
    [InlineData("Photos:MaxPixels", "100000000")]       // above the 24 MP design limit
    [InlineData("Photos:MaxPixels", "0")]
    [InlineData("Photos:MaxSide", "50000")]
    [InlineData("Photos:MaxDecodesPerUser", "0")]
    [InlineData("Photos:MaxDecodesPerUser", "50")]
    [InlineData("Photos:MaxConcurrentJobs", "0")]
    [InlineData("Photos:MaxConcurrentJobs", "999")]
    [InlineData("Photos:TimeoutSeconds", "0")]
    [InlineData("Photos:TimeoutSeconds", "100000")]
    [InlineData("Photos:DisplayLongEdge", "0")]
    [InlineData("Photos:DisplayQuality", "101")]
    [InlineData("Photos:ThumbLongEdge", "-5")]
    [InlineData("Photos:ThumbQuality", "0")]
    [InlineData("StorageCleanup:OrphanMinAgeMinutes", "5")]   // an upload in flight could be taken for an orphan
    [InlineData("StorageCleanup:BatchSize", "0")]
    [InlineData("StorageCleanup:MaxAttempts", "0")]
    [InlineData("StorageCleanup:DrainIntervalSeconds", "0")]
    [InlineData("StorageCleanup:MaxRowsRemovedPerSweep", "0")]
    [InlineData("StorageCleanup:MaxReconcileKeys", "10")]
    public async Task A_bad_value_stops_the_app_at_startup(string key, string value)
    {
        await Assert.ThrowsAsync<OptionsValidationException>(() => StartAsync(Config((key, value))));
    }

    [Fact]
    public async Task A_value_that_is_not_a_number_stops_the_app_too()
    {
        await Assert.ThrowsAnyAsync<Exception>(() => StartAsync(Config(("Photos:MaxFileBytes", "lots"))));
    }

    [Fact]
    public void The_upload_cap_cannot_be_set_above_what_the_request_body_cap_allows()
    {
        // The body cap is 8.65 MB and holds the 8 MB file plus form overhead.
        Assert.True(8 * 1024 * 1024 + 200_000 < SeedsBank.Server.Controllers.PlantPhotosController.MaxBody + 1);
        Assert.Equal(new PhotoOptions().MaxFileBytes, 8 * 1024 * 1024);
    }
}
