using System.Text.Json;
using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Tests.DTOs;

public class UtcDateTimeConverterTests
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    [Fact]
    public void A_timestamp_read_from_the_database_is_sent_with_a_Z()
    {
        var dto = new NewsPostDto { CreatedAt = new DateTime(2026, 11, 28, 20, 3, 23, 820, DateTimeKind.Unspecified) };

        var json = JsonSerializer.Serialize(dto, Web);

        Assert.Contains("\"createdAt\":\"2026-11-28T20:03:23.82Z\"", json);
    }

    [Fact]
    public void A_Utc_timestamp_is_sent_unchanged_with_a_Z()
    {
        var dto = new WorkerDto { CreatedAt = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc) };

        Assert.Contains("\"createdAt\":\"2026-01-02T03:04:05Z\"", JsonSerializer.Serialize(dto, Web));
    }

    [Fact]
    public void A_nullable_timestamp_writes_null_and_a_Z()
    {
        Assert.Contains("\"stableMarkedAt\":null", JsonSerializer.Serialize(new LineDto(), Web));

        var marked = new LineDto { StableMarkedAt = new DateTime(2026, 5, 1, 9, 0, 0, DateTimeKind.Unspecified) };
        Assert.Contains("\"stableMarkedAt\":\"2026-05-01T09:00:00Z\"", JsonSerializer.Serialize(marked, Web));
    }

    [Fact]
    public void Calendar_dates_stay_without_an_offset()
    {
        var dto = new FieldDto
        {
            CreatedAt = new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Unspecified),
            SowingDate = new DateTime(2026, 4, 15),
            HarvestDate = new DateTime(2026, 8, 1),
        };

        var json = JsonSerializer.Serialize(dto, Web);

        Assert.Contains("\"createdAt\":\"2026-03-01T12:00:00Z\"", json);
        Assert.Contains("\"sowingDate\":\"2026-04-15T00:00:00\"", json);
        Assert.Contains("\"harvestDate\":\"2026-08-01T00:00:00\"", json);
    }

    [Fact]
    public void Reading_a_timestamp_with_or_without_Z_gives_Utc()
    {
        var withZ = JsonSerializer.Deserialize<NewsPostDto>("{\"createdAt\":\"2026-11-28T20:03:23Z\"}", Web)!;
        var without = JsonSerializer.Deserialize<NewsPostDto>("{\"createdAt\":\"2026-11-28T20:03:23\"}", Web)!;

        Assert.Equal(DateTimeKind.Utc, withZ.CreatedAt.Kind);
        Assert.Equal(withZ.CreatedAt, without.CreatedAt);
    }
}
