namespace SeedsBank.Server.Services.Photos;

public static class PhotoOptionsExtensions
{
    // Section "Photos", validated when the app starts: a bad value stops it instead of quietly removing a safety limit.
    public static IServiceCollection AddPhotoOptions(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<PhotoOptions>()
            .Bind(configuration.GetSection(PhotoOptions.SectionName))
            .ValidateDataAnnotations()
            .ValidateOnStart();
        return services;
    }
}
