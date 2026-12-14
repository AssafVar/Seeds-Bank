using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Photos;

// Signed links on the photo answers, the batch of links, and the photo count and cover on plant lists.
public class PhotoDeliveryTests
{
    private const string User = "u1";
    private const string Project = "p1";

    private sealed class TinyProcessor : IPlantImageProcessor
    {
        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default) =>
            Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
    }

    private sealed record World(TestServices S, PlantPhotoService Service, PlantDto Plant, PlantDto Other)
    {
        public SeedsBank.Server.Data.AppDbContext Db => S.Db;
    }

    private static async Task<World> NewAsync(PedigreeOptions? options = null)
    {
        var s = TestServices.Create(options);
        await s.ProjectAsync(User, Project);
        var service = new PlantPhotoService(s.Db, s.Storage, new TinyProcessor(), Options.Create(s.Options),
            Options.Create(new PhotoOptions()), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());
        return new World(s, service, await s.FounderAsync(Project), await s.FounderAsync(Project));
    }

    private static UploadPlantPhotoRequest Upload(Guid? id = null) => new()
    {
        File = new FormFile(new MemoryStream(new byte[] { 1, 2, 3 }), 0, 3, "file", "a.jpg"),
        PhotoId = id ?? Guid.NewGuid(),
    };

    private static async Task<PlantPhotoDto> AddAsync(World w, PlantDto? plant = null) =>
        (await w.Service.UploadAsync(Project, User, (plant ?? w.Plant).PlantId, Upload()))!.Photo;

    // ---- links on the photo answers ----

    [Fact]
    public async Task Every_photo_answer_carries_a_display_link_a_thumbnail_link_and_an_expiry_about_60_seconds_away()
    {
        var w = await NewAsync();
        var before = DateTime.UtcNow;

        var created = await AddAsync(w);
        var listed = Assert.Single((await w.Service.ListAsync(Project, w.Plant.PlantId))!);
        var single = (await w.Service.GetAsync(Project, w.Plant.PlantId, created.PhotoId))!;
        var edited = (await w.Service.UpdateAsync(Project, w.Plant.PlantId, created.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 6, 1), Caption = "x" }))!;
        var replay = (await w.Service.UploadAsync(Project, User, w.Plant.PlantId, Upload(created.PhotoId)))!;

        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        foreach (var dto in new[] { created, listed, single, edited, replay.Photo })
        {
            Assert.Equal(FakeFileStorage.UrlFor(row.ObjectKey), dto.Url);
            Assert.Equal(FakeFileStorage.UrlFor(row.ThumbKey), dto.ThumbUrl);
            Assert.InRange(dto.UrlExpiresAt, before.AddSeconds(59), DateTime.UtcNow.AddSeconds(61));
        }
        Assert.False(replay.Created);
    }

    [Fact]
    public async Task Links_are_signed_for_exactly_60_seconds_and_pin_the_content_type_to_jpeg()
    {
        var w = await NewAsync();
        var photo = await AddAsync(w);

        await w.Service.GetAsync(Project, w.Plant.PlantId, photo.PhotoId);

        Assert.Equal(TimeSpan.FromSeconds(60), w.S.Storage.LastUrlLifetime);
        Assert.Equal("image/jpeg", w.S.Storage.LastUrlContentType);
    }

    [Fact]
    public async Task No_storage_key_or_bucket_path_is_in_any_photo_answer_except_inside_the_signed_links()
    {
        var w = await NewAsync();
        var photo = await AddAsync(w);
        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        var batch = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { photo.PhotoId }, Size = "thumb" });

        var json = JsonSerializer.Serialize(new { photo, list = await w.Service.ListAsync(Project, w.Plant.PlantId), batch });

        // The only strings that name a key are the links; strip them and nothing of a key may remain.
        var stripped = json.Replace(FakeFileStorage.UrlFor(row.ObjectKey), "").Replace(FakeFileStorage.UrlFor(row.ThumbKey), "");
        Assert.DoesNotContain(row.ObjectKey, stripped);
        Assert.DoesNotContain(row.ThumbKey, stripped);
        Assert.DoesNotContain("objectKey", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("thumbKey", json, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Getting_one_photo_is_scoped_by_project_plant_and_photo()
    {
        var w = await NewAsync();
        var photo = await AddAsync(w);

        Assert.NotNull(await w.Service.GetAsync(Project, w.Plant.PlantId, photo.PhotoId));
        w.S.Storage.UrlKeys.Clear();
        Assert.Null(await w.Service.GetAsync(Project, w.Other.PlantId, photo.PhotoId));          // another plant
        Assert.Null(await w.Service.GetAsync("another-project", w.Plant.PlantId, photo.PhotoId)); // another project
        Assert.Null(await w.Service.GetAsync(Project, w.Plant.PlantId, Guid.NewGuid()));          // no such photo
        Assert.Empty(w.S.Storage.UrlKeys);                                                        // no link was made for the misses
    }

    // ---- the batch ----

    [Fact]
    public async Task The_batch_answers_thumb_or_display_links_for_the_asked_photos_only()
    {
        var w = await NewAsync();
        var a = await AddAsync(w);
        var b = await AddAsync(w, w.Other);
        await AddAsync(w); // not asked for
        var rows = await w.Db.PlantPhotos.AsNoTracking().ToListAsync();
        string Obj(Guid id) => rows.Single(r => r.PhotoId == id).ObjectKey;
        string Thumb(Guid id) => rows.Single(r => r.PhotoId == id).ThumbKey;
        var before = DateTime.UtcNow;

        var thumbs = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { a.PhotoId, b.PhotoId }, Size = "thumb" });
        var full = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { a.PhotoId }, Size = "display" });

        Assert.Equal(new[] { a.PhotoId, b.PhotoId }.OrderBy(i => i), thumbs.Items.Select(i => i.PhotoId).OrderBy(i => i));
        Assert.All(thumbs.Items, i => Assert.Equal(FakeFileStorage.UrlFor(Thumb(i.PhotoId)), i.Url));
        Assert.Equal(FakeFileStorage.UrlFor(Obj(a.PhotoId)), Assert.Single(full.Items).Url);
        Assert.All(thumbs.Items.Concat(full.Items), i => Assert.InRange(i.ExpiresAt, before.AddSeconds(59), DateTime.UtcNow.AddSeconds(61)));
        Assert.Equal(TimeSpan.FromSeconds(60), w.S.Storage.LastUrlLifetime);
        Assert.Equal("image/jpeg", w.S.Storage.LastUrlContentType);
    }

    [Fact]
    public async Task Unknown_and_foreign_ids_are_silently_left_out_and_cost_no_link()
    {
        var w = await NewAsync();
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        var foreign = (await w.Service.UploadAsync("p2", "u2", theirs.PlantId, Upload()))!.Photo;
        var mine = await AddAsync(w);
        w.S.Storage.UrlKeys.Clear();

        var answer = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest
        {
            PhotoIds = new[] { foreign.PhotoId, Guid.NewGuid(), Guid.Empty, mine.PhotoId },
            Size = "display",
        });

        Assert.Equal(mine.PhotoId, Assert.Single(answer.Items).PhotoId);
        Assert.Equal(1, w.S.Storage.UrlKeys.Count);
        // Indistinguishable: asking only for the foreign id answers the same as asking for a made-up one.
        var foreignOnly = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { foreign.PhotoId }, Size = "thumb" });
        var missingOnly = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "thumb" });
        Assert.Equal(JsonSerializer.Serialize(missingOnly), JsonSerializer.Serialize(foreignOnly));
    }

    [Fact]
    public async Task A_repeated_id_gets_one_link_and_60_ids_are_allowed()
    {
        var w = await NewAsync();
        var photo = await AddAsync(w);

        var repeated = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = new[] { photo.PhotoId, photo.PhotoId, photo.PhotoId }, Size = "thumb" });
        var sixty = await w.Service.GetUrlsAsync(Project, new PhotoUrlsRequest { PhotoIds = Enumerable.Range(0, 59).Select(_ => Guid.NewGuid()).Append(photo.PhotoId).ToArray(), Size = "thumb" });

        Assert.Single(repeated.Items);
        Assert.Single(sixty.Items);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(61)]
    public async Task The_batch_refuses_none_and_more_than_60_ids(int count)
    {
        var w = await NewAsync();

        await TestServices.Rejects(() => w.Service.GetUrlsAsync(Project,
            new PhotoUrlsRequest { PhotoIds = Enumerable.Range(0, count).Select(_ => Guid.NewGuid()).ToArray(), Size = "thumb" }),
            PedigreeCodes.InvalidInput, 400);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("big")]
    [InlineData("THUMB")]
    public async Task The_batch_refuses_any_size_but_thumb_or_display(string? size)
    {
        var w = await NewAsync();

        var ex = await TestServices.Rejects(() => w.Service.GetUrlsAsync(Project,
            new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = size }), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("size", ex.Field);
    }

    // ---- photo count and cover on plants ----

    [Fact]
    public async Task A_plant_page_shows_each_plants_photo_count_and_the_first_added_photo_as_cover()
    {
        var w = await NewAsync();
        var first = await AddAsync(w);
        var second = await AddAsync(w);
        var third = await AddAsync(w);
        var otherOne = await AddAsync(w, w.Other);
        var bare = await w.S.FounderAsync(Project);
        // Make "first added" unambiguous whatever order the clock gave them.
        var rows = await w.Db.PlantPhotos.Where(p => p.PlantId == w.Plant.PlantId).ToListAsync();
        rows.Single(r => r.PhotoId == first.PhotoId).CreatedAt = new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc);
        rows.Single(r => r.PhotoId == second.PhotoId).CreatedAt = new DateTime(2026, 6, 1, 9, 0, 0, DateTimeKind.Utc);
        rows.Single(r => r.PhotoId == third.PhotoId).CreatedAt = new DateTime(2026, 6, 1, 10, 0, 0, DateTimeKind.Utc);
        await w.Db.SaveChangesAsync();

        var page = await w.S.Plants.GetPlantsAsync(Project, new PlantListQuery { PageSize = 50 });

        var plant = page.Items.Single(p => p.PlantId == w.Plant.PlantId);
        Assert.Equal(3, plant.PhotoCount);
        Assert.Equal(first.PhotoId, plant.CoverPhotoId);
        var other = page.Items.Single(p => p.PlantId == w.Other.PlantId);
        Assert.Equal(1, other.PhotoCount);
        Assert.Equal(otherOne.PhotoId, other.CoverPhotoId);
        var none = page.Items.Single(p => p.PlantId == bare.PlantId);
        Assert.Equal(0, none.PhotoCount);
        Assert.Null(none.CoverPhotoId);
        // The detail answer has the same fields.
        Assert.Equal(3, (await w.S.Plants.GetPlantAsync(Project, w.Plant.PlantId))!.PhotoCount);
    }

    [Fact]
    public async Task Deleting_the_cover_moves_the_cover_to_the_next_oldest_and_deleting_the_last_clears_it()
    {
        var w = await NewAsync();
        var first = await AddAsync(w);
        var second = await AddAsync(w);
        var rows = await w.Db.PlantPhotos.ToListAsync();
        rows.Single(r => r.PhotoId == first.PhotoId).CreatedAt = new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc);
        rows.Single(r => r.PhotoId == second.PhotoId).CreatedAt = new DateTime(2026, 6, 1, 9, 0, 0, DateTimeKind.Utc);
        await w.Db.SaveChangesAsync();

        await w.Service.DeleteAsync(Project, w.Plant.PlantId, first.PhotoId);
        var afterFirst = (await w.S.Plants.GetPlantAsync(Project, w.Plant.PlantId))!;
        await w.Service.DeleteAsync(Project, w.Plant.PlantId, second.PhotoId);
        var afterBoth = (await w.S.Plants.GetPlantAsync(Project, w.Plant.PlantId))!;

        Assert.Equal((1, second.PhotoId), (afterFirst.PhotoCount, afterFirst.CoverPhotoId));
        Assert.Equal(0, afterBoth.PhotoCount);
        Assert.Null(afterBoth.CoverPhotoId);
    }

    [Fact]
    public async Task Another_projects_photos_never_count_for_a_plant_here()
    {
        var w = await NewAsync();
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        await w.Service.UploadAsync("p2", "u2", theirs.PlantId, Upload());
        var count = (await w.S.Plants.GetPlantsAsync(Project, new PlantListQuery { PageSize = 50 })).Items.Sum(p => p.PhotoCount);

        Assert.Equal(0, count);
    }

    [Fact]
    public async Task The_selection_ranking_rows_carry_photo_count_and_cover_too()
    {
        var w = await NewAsync();
        await AddAsync(w);
        await AddAsync(w);
        var populationId = (await w.S.Plants.GetPlantAsync(Project, w.Plant.PlantId))!.PopulationId;

        var ranking = (await w.S.Selection.GetRankingAsync(Project, populationId, new RankingQuery(1, 50, null, null, "tag")))!;

        var row = ranking.Items.Items.Single(r => r.PlantId == w.Plant.PlantId);
        Assert.Equal(2, row.PhotoCount);
        Assert.NotNull(row.CoverPhotoId);
        var other = ranking.Items.Items.Single(r => r.PlantId == w.Other.PlantId);
        Assert.Equal(0, other.PhotoCount);
        Assert.Null(other.CoverPhotoId);
    }
}
