using Microsoft.AspNetCore.Diagnostics;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services;

// The last-resort error answer. A PedigreeException that slipped past a
// controller still gets its { message, field, code } answer, and is logged by
// code only: its message holds tags the caller sent. Everything else is a
// generic 500 (the exception goes to the log, never to the client).
public static class GlobalExceptionHandler
{
    public static async Task HandleAsync(HttpContext context)
    {
        var error = context.Features.Get<IExceptionHandlerFeature>()?.Error;
        var logger = context.RequestServices.GetRequiredService<ILogger<Program>>();

        context.Response.ContentType = "application/json";

        if (error is PedigreeException pedigree)
        {
            logger.LogWarning("Pedigree rule {Code} escaped a controller on {Path}", pedigree.Code, context.Request.Path.Value);
            context.Response.StatusCode = pedigree.StatusCode;
            if (pedigree.RetryAfterSeconds is { } retry) context.Response.Headers.RetryAfter = retry.ToString();
            await context.Response.WriteAsJsonAsync(new { message = pedigree.Message, field = pedigree.Field, code = pedigree.Code });
            return;
        }

        // A request body over a [RequestSizeLimit] (the photo upload): the server's own 413, never a 500.
        if (error is BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge })
        {
            context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
            await context.Response.WriteAsJsonAsync(new { message = "That request is too big.", code = "file_too_large" });
            return;
        }

        if (error is not null)
        {
            logger.LogError(error, "Unhandled exception on {Path}", context.Request.Path.Value);
        }

        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        await context.Response.WriteAsJsonAsync(new { message = "An unexpected error occurred." });
    }
}
