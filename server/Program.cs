using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.Email;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;

var builder = WebApplication.CreateBuilder(args);

var connectionString = builder.Configuration.GetConnectionString("Default");
// No EnableRetryOnFailure: PlantService runs user-initiated transactions,
// which EF's retrying execution strategy refuses.
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseNpgsql(connectionString));

builder.Services.AddAppAuthentication(builder.Configuration);

// Quotas and ancestor-walk caps for the breeding feature (section "Pedigree").
builder.Services.Configure<PedigreeOptions>(builder.Configuration.GetSection(PedigreeOptions.SectionName));

// The photo pipeline limits (section "Photos"): file size, pixel cap, concurrency, timeout.
builder.Services.AddPhotoOptions(builder.Configuration);
builder.Services.AddSingleton<IPlantImageProcessor, SkiaPlantImageProcessor>();
builder.Services.AddSingleton<UserDecodeGate>();
builder.Services.AddScoped<IPlantPhotoService, PlantPhotoService>();

// AI photo analysis (section "Ai"): off by default; with AI off only a Disabled client is registered.
builder.Services.AddAi(builder.Configuration, builder.Environment.IsDevelopment());

builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IProjectsService, ProjectsService>();
builder.Services.AddScoped<IHomeService, HomeService>();
builder.Services.AddScoped<IFieldBoardService, FieldBoardService>();
builder.Services.AddScoped<ILineService, LineService>();
builder.Services.AddScoped<IPlantService, PlantService>();
builder.Services.AddScoped<ITraitService, TraitService>();
builder.Services.AddScoped<IObservationService, ObservationService>();
builder.Services.AddScoped<IOfflineBundleService, OfflineBundleService>();
builder.Services.AddScoped<ISelectionService, SelectionService>();
builder.Services.AddScoped<IGroupService, GroupService>();
builder.Services.AddScoped<IPollinationService, PollinationService>();
builder.Services.AddScoped<ISeedLotService, SeedLotService>();
builder.Services.AddScoped<ISowingService, SowingService>();
builder.Services.AddScoped<ISiteContentService, SiteContentService>();
builder.Services.AddScoped<INewsService, NewsService>();
builder.Services.AddScoped<IFieldService, FieldService>();
builder.Services.AddScoped<IVegetableVarietyService, VegetableVarietyService>();
builder.Services.AddScoped<IWorkerService, WorkerService>();
builder.Services.AddScoped<IFieldWorkLogService, FieldWorkLogService>();
builder.Services.AddSingleton<IJwtTokenService, JwtTokenService>();
builder.Services.AddFileStorage(builder.Configuration);
builder.Services.AddStorageCleanup(builder.Configuration);
builder.Services.AddEmail(builder.Configuration);

builder.Services.AddControllers().AddJsonOptions(options =>
{
    // The original client tolerated numeric-looking strings for
    // integer columns (e.g. editing the "generation" table cell); keep
    // that same leniency here instead of hard-rejecting the request.
    options.JsonSerializerOptions.NumberHandling = JsonNumberHandling.AllowReadingFromString;
});
builder.Services.AddSameOriginHosting(builder.Configuration);
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var app = builder.Build();

// Fail fast on missing or unsafe configuration (after Build() so `dotnet ef` still works).
StartupChecks.Validate(app.Configuration, app.Environment.IsDevelopment());

if (app.Configuration.GetValue<bool>("Database:MigrateOnStartup"))
{
    using var scope = app.Services.CreateScope();
    await scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.MigrateAsync();
}
await app.CreateBucketIfMissingAsync();

// Proxy headers first, so everything below sees the real scheme and client IP.
app.UseSameOriginHostingPreAuth();
app.UseExceptionHandler(errorApp => errorApp.Run(GlobalExceptionHandler.HandleAsync));

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseAuthentication();
app.UseAuthorization();

app.MapSameOriginHosting();

app.Run();
