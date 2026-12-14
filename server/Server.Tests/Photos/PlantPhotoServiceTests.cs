using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Photos;

// The photo service on the in-memory database: what is stored, what is refused, and that nothing is
// left behind in storage when a write does not happen. (Ownership and routes: RouteSweepTests, PlantPhotosOwnershipTests.)
public class PlantPhotoServiceTests
{
    private const string User = "u1";
    private const string Project = "p1";

    // A processor that does no image work and counts its calls (for "this ran before / without the pipeline").
    private sealed class CountingProcessor : IPlantImageProcessor
    {
        public int Calls;
        public Action? OnProcess;

        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default)
        {
            Calls++;
            OnProcess?.Invoke();
            return Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
        }
    }

    private sealed class World
    {
        public required TestServices S { get; init; }
        public required PlantPhotoService Service { get; init; }
        public required CountingProcessor Counter { get; init; }
        public required PlantDto Plant { get; init; }
        public required PlantDto Other { get; init; }
        public FakeFileStorage Storage => S.Storage;
        public AppDbContext Db => S.Db;

        // Deleted objects leave through the storage outbox; the worker is run by hand.
        public Task<int> DrainAsync() => S.Cleaner.DrainOnceAsync();
    }

    // With the real Skia pipeline unless `counting` asks for the counter.
    private static async Task<World> NewAsync(PedigreeOptions? options = null, bool counting = false, PhotoOptions? photoOptions = null, UserDecodeGate? gate = null, bool uploadsEnabled = true)
    {
        var s = TestServices.Create(options);
        await s.ProjectAsync(User, Project);
        var counter = new CountingProcessor();
        photoOptions ??= new PhotoOptions();
        photoOptions.UploadsEnabled = uploadsEnabled;
        IPlantImageProcessor processor = counting ? counter : s.Images;
        var service = new PlantPhotoService(s.Db, s.Storage, processor, Options.Create(s.Options),
            Options.Create(photoOptions), NullLogger<PlantPhotoService>.Instance, gate ?? new UserDecodeGate());
        return new World
        {
            S = s, Service = service, Counter = counter,
            Plant = await s.FounderAsync(Project), Other = await s.FounderAsync(Project),
        };
    }

    private static UploadPlantPhotoRequest Upload(byte[]? bytes = null, Guid? photoId = null, string fileName = "IMG_0001.JPG",
        string? caption = null, int? traitId = null, DateOnly? takenOn = null)
    {
        bytes ??= PhotoFixtures.Jpeg();
        var stream = new MemoryStream(bytes);
        return new UploadPlantPhotoRequest
        {
            File = new FormFile(stream, 0, bytes.Length, "file", fileName) { Headers = new HeaderDictionary(), ContentType = "image/png" },
            PhotoId = photoId ?? Guid.NewGuid(),
            Caption = caption,
            TraitId = traitId,
            TakenOn = takenOn,
        };
    }

    private static Task<UploadPhotoResult?> Send(World w, UploadPlantPhotoRequest request, string? plantId = null, string project = Project, string user = User) =>
        w.Service.UploadAsync(project, user, plantId ?? w.Plant.PlantId, request);

    private static async Task<PedigreeException> Rejects(Func<Task> action, string code, int? status = null) =>
        await TestServices.Rejects(action, code, status);

    // ---- create ----

    [Fact]
    public async Task Upload_stores_a_row_and_two_jpegs_under_server_made_keys()
    {
        var w = await NewAsync();
        var request = Upload(fileName: "../../etc/passwd.png", caption: "  First flower ");

        var result = (await Send(w, request))!;

        Assert.True(result.Created);
        var dto = result.Photo;
        Assert.Equal(request.PhotoId, dto.PhotoId);
        Assert.Equal(w.Plant.PlantId, dto.PlantId);
        Assert.Equal("First flower", dto.Caption);
        Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow), dto.TakenOn);
        Assert.Equal((64, 32), (dto.Width, dto.Height));
        Assert.True(dto.Bytes > 0);

        var row = await w.Db.PlantPhotos.SingleAsync();
        Assert.Equal(2, w.Storage.Objects.Count);
        Assert.All(w.Storage.Objects.Values, o => Assert.Equal("image/jpeg", o.ContentType));
        Assert.StartsWith($"plant-photos/{User}/{w.Plant.PlantId}/", row.ObjectKey);
        Assert.EndsWith(".jpg", row.ObjectKey);
        Assert.EndsWith("-t.jpg", row.ThumbKey);
        // Nothing the client chose, and not the project id, is in a key.
        foreach (var key in w.Storage.Objects.Keys)
        {
            Assert.DoesNotContain(Project, key.Split('/').Skip(1).Take(2));
            Assert.DoesNotContain("passwd", key);
            Assert.DoesNotContain("IMG_0001", key);
        }
        Assert.Equal(w.Storage.Objects[row.ObjectKey].Bytes.Length, row.Bytes);
    }

    [Fact]
    public async Task Two_photos_get_different_random_keys()
    {
        var w = await NewAsync();

        await Send(w, Upload());
        await Send(w, Upload());

        var keys = await w.Db.PlantPhotos.Select(p => p.ObjectKey).ToListAsync();
        Assert.Equal(2, keys.Distinct().Count());
        var id = keys[0].Split('/').Last().Replace(".jpg", "");
        Assert.Equal(32, id.Length);
    }

    [Fact]
    public async Task A_phone_picture_is_stored_without_its_location()
    {
        var w = await NewAsync();

        await Send(w, Upload(PhotoFixtures.JpegWithMetadata(), fileName: "x.jpg"));

        foreach (var stored in w.Storage.Objects.Values)
        {
            Assert.False(PhotoFixtures.Contains(stored.Bytes, PhotoFixtures.Secret));
            Assert.False(PhotoFixtures.Contains(stored.Bytes, "Exif"));
        }
    }

    [Fact]
    public async Task The_file_name_and_content_type_are_never_trusted()
    {
        var w = await NewAsync();

        // A PNG called .gif with a text content type is a PNG by its bytes: accepted.
        var png = Upload(PhotoFixtures.Png(), fileName: "x.gif");
        Assert.True((await Send(w, png))!.Created);

        // A GIF called .jpg is refused.
        await Rejects(() => Send(w, Upload(PhotoFixtures.Gif(), fileName: "x.jpg")), PedigreeCodes.InvalidImage, 400);
    }

    [Theory]
    [InlineData("gif")]
    [InlineData("heic")]
    [InlineData("svg")]
    [InlineData("junk")]
    public async Task A_picture_that_is_not_allowed_is_refused_and_nothing_is_stored(string kind)
    {
        var w = await NewAsync();
        var bytes = kind switch { "gif" => PhotoFixtures.Gif(), "heic" => PhotoFixtures.Heic(), "svg" => PhotoFixtures.Text(), _ => new byte[500] };

        await Rejects(() => Send(w, Upload(bytes)), PedigreeCodes.InvalidImage, 400);

        Assert.Empty(w.Storage.Objects);
        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
    }

    [Fact]
    public async Task A_missing_file_or_an_empty_one_is_invalid_image()
    {
        var w = await NewAsync();
        var none = Upload();
        none.File = null;

        await Rejects(() => Send(w, none), PedigreeCodes.InvalidImage, 400);
        await Rejects(() => Send(w, Upload(Array.Empty<byte>())), PedigreeCodes.InvalidImage, 400);
    }

    [Fact]
    public async Task A_file_over_the_cap_is_refused_before_any_work()
    {
        var w = await NewAsync(counting: true, photoOptions: new PhotoOptions { MaxFileBytes = 100 });

        var ex = await Rejects(() => Send(w, Upload(new byte[101])), PedigreeCodes.FileTooLarge, 400);

        Assert.Equal("file", ex.Field);
        Assert.Equal(0, w.Counter.Calls);
        Assert.Empty(w.Storage.Objects);
    }

    [Fact]
    public async Task An_empty_photo_id_is_invalid_input()
    {
        var w = await NewAsync(counting: true);
        var request = Upload();
        request.PhotoId = Guid.Empty;

        var ex = await Rejects(() => Send(w, request), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("photoId", ex.Field);
        Assert.Equal(0, w.Counter.Calls);
    }

    [Theory]
    [InlineData("zero-width​space")]
    [InlineData("line\nbreak")]
    public async Task A_caption_with_invisible_or_control_characters_is_refused(string caption)
    {
        var w = await NewAsync(counting: true);

        var ex = await Rejects(() => Send(w, Upload(caption: caption)), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("caption", ex.Field);
        Assert.Empty(w.Storage.Objects);
    }

    [Fact]
    public async Task A_caption_over_200_characters_is_refused_and_exactly_200_is_kept()
    {
        var w = await NewAsync(counting: true);

        await Rejects(() => Send(w, Upload(caption: new string('a', 201))), PedigreeCodes.InvalidInput, 400);
        var ok = (await Send(w, Upload(caption: new string('a', 200))))!;

        Assert.Equal(200, ok.Photo.Caption!.Length);
    }

    [Fact]
    public async Task A_blank_caption_is_none()
    {
        var w = await NewAsync(counting: true);

        Assert.Null((await Send(w, Upload(caption: "   ")))!.Photo.Caption);
    }

    [Fact]
    public async Task A_date_far_in_the_future_is_refused_tomorrow_is_allowed_and_a_year_before_1900_is_refused()
    {
        var w = await NewAsync(counting: true);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        await Rejects(() => Send(w, Upload(takenOn: today.AddDays(2))), PedigreeCodes.FutureDate, 400);
        Assert.Equal(today.AddDays(1), (await Send(w, Upload(takenOn: today.AddDays(1))))!.Photo.TakenOn);
        await Rejects(() => Send(w, Upload(takenOn: new DateOnly(1800, 1, 1))), PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task A_plant_that_is_not_in_the_project_is_null_and_nothing_is_stored()
    {
        var w = await NewAsync(counting: true);

        Assert.Null(await Send(w, Upload(), plantId: "no-such-plant"));
        Assert.Null(await Send(w, Upload(), project: "no-such-project"));

        Assert.Equal(0, w.Counter.Calls);
        Assert.Empty(w.Storage.Objects);
    }

    // ---- replay and ids ----

    [Fact]
    public async Task The_same_photo_id_again_returns_the_stored_photo_and_stores_nothing_new()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        var first = (await Send(w, Upload(photoId: id, caption: "one")))!;
        var objects = w.Storage.Objects.Keys.OrderBy(k => k).ToList();

        // The retry carries different bytes and a different caption: both are ignored.
        using var other = PhotoFixtures.Solid(30, 30, SkiaSharp.SKColors.Green);
        var again = (await Send(w, Upload(PhotoFixtures.Encode(other, SkiaSharp.SKEncodedImageFormat.Png), photoId: id, caption: "two")))!;

        Assert.False(again.Created);
        Assert.Equal(first.Photo.PhotoId, again.Photo.PhotoId);
        Assert.Equal("one", again.Photo.Caption);
        Assert.Equal((64, 32), (again.Photo.Width, again.Photo.Height));
        Assert.Equal(1, await w.Db.PlantPhotos.CountAsync());
        Assert.Equal(objects, w.Storage.Objects.Keys.OrderBy(k => k).ToList());
    }

    [Fact]
    public async Task A_replay_does_not_run_the_pipeline()
    {
        var w = await NewAsync(counting: true);
        var id = Guid.NewGuid();
        await Send(w, Upload(photoId: id));

        await Send(w, Upload(photoId: id));

        Assert.Equal(1, w.Counter.Calls);
    }

    [Fact]
    public async Task A_replay_still_works_when_the_plant_is_full()
    {
        var w = await NewAsync(new PedigreeOptions { MaxPhotosPerPlant = 1 }, counting: true);
        var id = Guid.NewGuid();
        await Send(w, Upload(photoId: id));

        var again = (await Send(w, Upload(photoId: id)))!;

        Assert.False(again.Created);
    }

    [Fact]
    public async Task The_same_photo_id_for_another_plant_of_the_project_is_a_409_and_stores_nothing()
    {
        var w = await NewAsync(counting: true);
        var id = Guid.NewGuid();
        await Send(w, Upload(photoId: id));
        var objects = w.Storage.Objects.Count;

        var ex = await Rejects(() => Send(w, Upload(photoId: id), plantId: w.Other.PlantId), PedigreeCodes.PhotoIdConflict, 409);

        Assert.Equal("photoId", ex.Field);
        Assert.Equal(objects, w.Storage.Objects.Count);
        Assert.Equal(1, await w.Db.PlantPhotos.CountAsync());
    }

    [Fact]
    public async Task The_same_photo_id_in_another_users_project_is_independent_and_never_revealed()
    {
        var w = await NewAsync();
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        var id = Guid.NewGuid();
        var mine = (await Send(w, Upload(photoId: id, caption: "mine")))!;

        var other = (await w.Service.UploadAsync("p2", "u2", theirs.PlantId, Upload(photoId: id, caption: "theirs")))!;

        Assert.True(other.Created); // 201, the same answer as for any new id
        Assert.Equal("theirs", other.Photo.Caption);
        Assert.Equal(2, await w.Db.PlantPhotos.CountAsync());
        Assert.Equal("mine", (await w.Db.PlantPhotos.SingleAsync(p => p.ProjectId == Project)).Caption);
        Assert.NotEqual((await w.Db.PlantPhotos.SingleAsync(p => p.ProjectId == Project)).ObjectKey,
            (await w.Db.PlantPhotos.SingleAsync(p => p.ProjectId == "p2")).ObjectKey);
        Assert.Equal(id, mine.Photo.PhotoId);
    }

    // ---- caps ----

    [Fact]
    public async Task A_plant_takes_five_photos_and_the_sixth_is_photo_limit_without_decoding()
    {
        var w = await NewAsync(counting: true);
        for (var i = 0; i < 5; i++) Assert.True((await Send(w, Upload()))!.Created);
        var calls = w.Counter.Calls;
        var objects = w.Storage.Objects.Count;

        var ex = await Rejects(() => Send(w, Upload()), PedigreeCodes.PhotoLimit, 400);

        Assert.Equal("file", ex.Field);
        Assert.Equal(calls, w.Counter.Calls); // the early check ran before the pipeline
        Assert.Equal(objects, w.Storage.Objects.Count);
        // Another plant is not affected.
        Assert.True((await Send(w, Upload(), plantId: w.Other.PlantId))!.Created);
    }

    [Fact]
    public async Task The_project_cap_is_quota_exceeded()
    {
        var w = await NewAsync(new PedigreeOptions { MaxPhotosPerProject = 2 }, counting: true);
        await Send(w, Upload());
        await Send(w, Upload(), plantId: w.Other.PlantId);

        await Rejects(() => Send(w, Upload()), PedigreeCodes.QuotaExceeded, 400);

        Assert.Equal(2, await w.Db.PlantPhotos.CountAsync());
    }

    [Fact]
    public async Task The_account_cap_counts_all_the_users_projects_and_has_its_own_code()
    {
        var w = await NewAsync(new PedigreeOptions { MaxPhotosPerAccount = 3 }, counting: true);
        await w.S.ProjectAsync(User, "p-second");
        var second = await w.S.FounderAsync("p-second");
        await w.S.ProjectAsync("u2", "p-other");
        var stranger = await w.S.FounderAsync("p-other");
        await Send(w, Upload());
        await Send(w, Upload());
        await w.Service.UploadAsync("p-second", User, second.PlantId, Upload());

        var ex = await Rejects(() => w.Service.UploadAsync("p-second", User, second.PlantId, Upload()), PedigreeCodes.AccountPhotoLimit, 400);

        Assert.Contains("3", ex.Message);
        Assert.Equal(3, await w.Db.PlantPhotos.CountAsync());
        // Another account is unaffected by this one's total.
        Assert.True((await w.Service.UploadAsync("p-other", "u2", stranger.PlantId, Upload()))!.Created);
    }

    [Fact]
    public async Task The_caps_are_read_again_under_the_lock_and_objects_are_cleaned_up_when_a_race_was_lost()
    {
        var w = await NewAsync(new PedigreeOptions { MaxPhotosPerPlant = 1 }, counting: true);
        // While this upload is in the pipeline, "another request" fills the plant.
        w.Counter.OnProcess = () =>
        {
            w.Db.PlantPhotos.Add(new PlantPhoto
            {
                ProjectId = Project, PhotoId = Guid.NewGuid(), PlantId = w.Plant.PlantId, TakenOn = new DateOnly(2026, 1, 1),
                ObjectKey = "plant-photos/x/a.jpg", ThumbKey = "plant-photos/x/a-t.jpg", Width = 1, Height = 1, Bytes = 1,
            });
            w.Db.SaveChanges();
        };

        await Rejects(() => Send(w, Upload()), PedigreeCodes.PhotoLimit, 400);

        Assert.Equal(1, await w.Db.PlantPhotos.CountAsync());
        await w.DrainAsync(); // the outbox worker deletes the objects that no row points to
        Assert.Empty(w.Storage.Objects); // both of this upload's objects were deleted again
        Assert.Equal(2, w.Storage.DeletedKeys.Count);
    }

    [Fact]
    public async Task When_a_request_with_the_same_photo_id_wins_the_race_ours_is_a_replay_and_its_objects_are_deleted()
    {
        var w = await NewAsync(counting: true);
        var id = Guid.NewGuid();
        w.Counter.OnProcess = () =>
        {
            w.Db.PlantPhotos.Add(new PlantPhoto
            {
                ProjectId = Project, PhotoId = id, PlantId = w.Plant.PlantId, TakenOn = new DateOnly(2026, 1, 1),
                ObjectKey = "plant-photos/x/winner.jpg", ThumbKey = "plant-photos/x/winner-t.jpg", Width = 1, Height = 1, Bytes = 1,
            });
            w.Db.SaveChanges();
        };

        var result = (await Send(w, Upload(photoId: id)))!;

        Assert.False(result.Created);
        Assert.Equal(1, await w.Db.PlantPhotos.CountAsync());
        await w.DrainAsync();
        Assert.Empty(w.Storage.Objects);
    }

    // ---- storage failures ----

    [Fact]
    public async Task A_storage_failure_stores_no_row_and_leaves_no_object()
    {
        var w = await NewAsync();
        w.Storage.FailUploadWhen = key => key.EndsWith("-t.jpg"); // the display image went up, the thumbnail did not

        await Assert.ThrowsAsync<IOException>(() => Send(w, Upload()));

        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
        await w.DrainAsync();
        Assert.Empty(w.Storage.Objects);
    }

    [Fact]
    public async Task A_failing_cleanup_does_not_hide_the_original_error()
    {
        var w = await NewAsync();
        w.Storage.FailUploadWhen = key => key.EndsWith("-t.jpg");
        w.Storage.FailDeletes = true;

        await Assert.ThrowsAsync<IOException>(() => Send(w, Upload()));
    }

    // ---- list, edit, delete ----

    [Fact]
    public async Task The_list_is_oldest_first_and_only_that_plants_photos()
    {
        var w = await NewAsync();
        var a = (await Send(w, Upload(caption: "a")))!.Photo;
        await Task.Delay(5);
        var b = (await Send(w, Upload(caption: "b")))!.Photo;
        await Send(w, Upload(caption: "elsewhere"), plantId: w.Other.PlantId);

        var list = (await w.Service.ListAsync(Project, w.Plant.PlantId))!;

        Assert.Equal(new[] { a.PhotoId, b.PhotoId }, list.Select(p => p.PhotoId));
        Assert.Null(await w.Service.ListAsync(Project, "no-such-plant"));
        Assert.Null(await w.Service.ListAsync("another-project", w.Plant.PlantId));
        Assert.Empty((await w.Service.ListAsync(Project, w.Other.PlantId))!.Where(p => p.Caption == "a"));
    }

    [Fact]
    public async Task No_answer_carries_a_key_and_the_only_links_are_the_signed_ones()
    {
        var w = await NewAsync();
        var photo = (await Send(w, Upload()))!.Photo;
        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();

        var json = System.Text.Json.JsonSerializer.Serialize(new object[] { photo, (await w.Service.ListAsync(Project, w.Plant.PlantId))! });

        // The two signed links are the only place a storage path may show; with them taken out nothing is left.
        var stripped = json.Replace(FakeFileStorage.UrlFor(row.ObjectKey), "").Replace(FakeFileStorage.UrlFor(row.ThumbKey), "");
        Assert.Contains(FakeFileStorage.UrlFor(row.ObjectKey), json);
        Assert.DoesNotContain("plant-photos", stripped);
        Assert.DoesNotContain("http", stripped);
        Assert.DoesNotContain("key", stripped, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Edit_replaces_the_date_caption_and_trait_link()
    {
        var w = await NewAsync();
        var trait = await w.S.AddTraitAsync(Project, "Leaf", "text");
        var photo = (await Send(w, Upload(caption: "old", traitId: trait.Id)))!.Photo;

        var edited = (await w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 6, 1), Caption = "new", TraitId = null }))!;

        Assert.Equal(new DateOnly(2026, 6, 1), edited.TakenOn);
        Assert.Equal("new", edited.Caption);
        Assert.Null(edited.TraitId);
        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        Assert.Equal((new DateOnly(2026, 6, 1), "new", (int?)null), (row.TakenOn, row.Caption, row.TraitId));
        Assert.Equal(photo.CreatedAt, edited.CreatedAt);

        var relinked = (await w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 6, 1), TraitId = trait.Id }))!;
        Assert.Equal(trait.Id, relinked.TraitId);
        Assert.Null(relinked.Caption);
    }

    [Fact]
    public async Task Edit_validates_like_upload_and_changes_nothing_on_a_refusal()
    {
        var w = await NewAsync();
        var photo = (await Send(w, Upload(caption: "keep")))!.Photo;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        await Rejects(() => w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = today.AddDays(5), Caption = "x" }), PedigreeCodes.FutureDate, 400);
        await Rejects(() => w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = today, Caption = new string('a', 201) }), PedigreeCodes.InvalidInput, 400);
        await Rejects(() => w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = null }), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("keep", (await w.Db.PlantPhotos.AsNoTracking().SingleAsync()).Caption);
    }

    [Fact]
    public async Task Edit_and_delete_by_the_wrong_plant_project_or_photo_id_are_not_found()
    {
        var w = await NewAsync();
        var photo = (await Send(w, Upload()))!.Photo;
        var edit = new UpdatePlantPhotoRequest { TakenOn = DateOnly.FromDateTime(DateTime.UtcNow), Caption = "hijacked" };

        Assert.Null(await w.Service.UpdateAsync(Project, w.Other.PlantId, photo.PhotoId, edit));
        Assert.Null(await w.Service.UpdateAsync("another-project", w.Plant.PlantId, photo.PhotoId, edit));
        Assert.Null(await w.Service.UpdateAsync(Project, w.Plant.PlantId, Guid.NewGuid(), edit));
        Assert.False(await w.Service.DeleteAsync(Project, w.Other.PlantId, photo.PhotoId));
        Assert.False(await w.Service.DeleteAsync("another-project", w.Plant.PlantId, photo.PhotoId));
        Assert.False(await w.Service.DeleteAsync(Project, w.Plant.PlantId, Guid.NewGuid()));

        Assert.Equal(1, await w.Db.PlantPhotos.CountAsync());
        Assert.Null((await w.Db.PlantPhotos.AsNoTracking().SingleAsync()).Caption);
        Assert.Equal(2, w.Storage.Objects.Count);
    }

    [Fact]
    public async Task Delete_removes_the_row_and_both_objects_and_frees_the_slot()
    {
        var w = await NewAsync(new PedigreeOptions { MaxPhotosPerPlant = 1 });
        var photo = (await Send(w, Upload()))!.Photo;

        Assert.True(await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId));

        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
        await w.DrainAsync();
        Assert.Empty(w.Storage.Objects);
        Assert.True((await Send(w, Upload()))!.Created);
        Assert.False(await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId)); // already gone
    }

    [Fact]
    public async Task Delete_still_deletes_the_row_when_storage_is_down()
    {
        var w = await NewAsync();
        var photo = (await Send(w, Upload()))!.Photo;
        w.Storage.FailDeletes = true;

        Assert.True(await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId));

        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
    }

    // ---- traits ----

    [Fact]
    public async Task A_trait_of_another_project_is_not_found_and_stores_nothing()
    {
        var w = await NewAsync(counting: true);
        await w.S.ProjectAsync("u2", "p2");
        var foreign = await w.S.AddTraitAsync("p2", "Secret trait", "text");

        var ex = await Rejects(() => Send(w, Upload(traitId: foreign.Id)), PedigreeCodes.TraitNotFound, 404);
        await Rejects(() => Send(w, Upload(traitId: 987654)), PedigreeCodes.TraitNotFound, 404);

        Assert.Equal("traitId", ex.Field);
        Assert.DoesNotContain("Secret", ex.Message);
        Assert.Empty(w.Storage.Objects);
        // The same answer for an edit.
        var photo = (await Send(w, Upload()))!.Photo;
        await Rejects(() => w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = DateOnly.FromDateTime(DateTime.UtcNow), TraitId = foreign.Id }), PedigreeCodes.TraitNotFound, 404);
    }

    [Fact]
    public async Task An_archived_trait_cannot_be_newly_linked_but_an_existing_link_may_stay()
    {
        var w = await NewAsync(counting: true);
        var trait = await w.S.AddTraitAsync(Project, "Leaf", "text");
        var photo = (await Send(w, Upload(traitId: trait.Id)))!.Photo;
        var tracked = await w.Db.TraitDefinitions.SingleAsync(t => t.Id == trait.Id);
        tracked.IsArchived = true;
        await w.Db.SaveChangesAsync();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        await Rejects(() => Send(w, Upload(traitId: trait.Id)), PedigreeCodes.TraitArchived, 409);
        var kept = await w.Service.UpdateAsync(Project, w.Plant.PlantId, photo.PhotoId, new UpdatePlantPhotoRequest { TakenOn = today, Caption = "still linked", TraitId = trait.Id });
        Assert.Equal(trait.Id, kept!.TraitId);

        var other = (await Send(w, Upload()))!.Photo;
        await Rejects(() => w.Service.UpdateAsync(Project, w.Plant.PlantId, other.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = today, TraitId = trait.Id }), PedigreeCodes.TraitArchived, 409);
    }

    [Fact]
    public async Task Deleting_a_trait_keeps_the_photo_and_clears_the_link()
    {
        var w = await NewAsync();
        var trait = await w.S.AddTraitAsync(Project, "Leaf", "text");
        var linked = (await Send(w, Upload(traitId: trait.Id)))!.Photo;
        var unlinked = (await Send(w, Upload()))!.Photo;

        await w.S.Traits.DeleteAsync(Project, trait.Id, confirm: true);

        w.Db.ChangeTracker.Clear();
        var rows = await w.Db.PlantPhotos.AsNoTracking().ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, r => Assert.Null(r.TraitId));
        Assert.Equal(4, w.Storage.Objects.Count); // the pictures stay too
        Assert.Contains(rows, r => r.PhotoId == linked.PhotoId);
        Assert.Contains(rows, r => r.PhotoId == unlinked.PhotoId);
    }

    // ---- plants ----

    [Fact]
    public async Task Deleting_a_plant_deletes_its_photos_and_their_objects_and_only_its_own()
    {
        var w = await NewAsync();
        await Send(w, Upload());
        await Send(w, Upload());
        var keep = (await Send(w, Upload(), plantId: w.Other.PlantId))!.Photo;
        var keptObjects = (await w.Db.PlantPhotos.AsNoTracking().SingleAsync(p => p.PhotoId == keep.PhotoId));

        var result = await w.S.Plants.DeleteAsync(Project, w.Plant.PlantId, confirm: false);

        Assert.Equal(DeletePlantStatus.Deleted, result.Status);
        var left = await w.Db.PlantPhotos.AsNoTracking().ToListAsync();
        Assert.Equal(keep.PhotoId, Assert.Single(left).PhotoId);
        await w.DrainAsync();
        Assert.Equal(new[] { keptObjects.ObjectKey, keptObjects.ThumbKey }.OrderBy(k => k), w.Storage.Objects.Keys.OrderBy(k => k));
    }

    [Fact]
    public async Task A_plant_delete_that_fails_to_clean_storage_still_succeeds()
    {
        var w = await NewAsync();
        await Send(w, Upload());
        w.Storage.FailDeletes = true;

        var result = await w.S.Plants.DeleteAsync(Project, w.Plant.PlantId, confirm: false);

        Assert.Equal(DeletePlantStatus.Deleted, result.Status);
        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
    }

    [Fact]
    public void Key_segments_that_are_not_plain_ids_are_hashed_so_a_key_can_never_climb_out_of_its_folder()
    {
        Assert.Equal("abc-DEF_123", PlantPhotoService.KeySegment("abc-DEF_123"));
        var hashed = PlantPhotoService.KeySegment("../../other/user");
        Assert.DoesNotContain("/", hashed);
        Assert.DoesNotContain(".", hashed);
        Assert.Equal(64, hashed.Length);
        Assert.Equal(64, PlantPhotoService.KeySegment("").Length);
    }

    // ---- the release gate ----

    [Fact]
    public async Task While_uploads_are_off_the_upload_is_a_503_uploads_disabled_with_retry_after_and_does_nothing()
    {
        var w = await NewAsync(counting: true, uploadsEnabled: false);

        var ex = await Rejects(() => Send(w, Upload()), PedigreeCodes.UploadsDisabled, 503);

        Assert.Equal(60, ex.RetryAfterSeconds);
        Assert.Equal(0, w.Counter.Calls);
        Assert.Empty(w.Storage.Objects);
        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
    }

    [Fact]
    public async Task While_uploads_are_off_list_edit_and_delete_still_work()
    {
        var w = await NewAsync(counting: true, uploadsEnabled: false);
        var id = Guid.NewGuid();
        w.Db.PlantPhotos.Add(new PlantPhoto
        {
            ProjectId = Project, PhotoId = id, PlantId = w.Plant.PlantId, TakenOn = new DateOnly(2026, 1, 1),
            ObjectKey = "plant-photos/x/a.jpg", ThumbKey = "plant-photos/x/a-t.jpg", Width = 1, Height = 1, Bytes = 1,
        });
        await w.Db.SaveChangesAsync();

        Assert.Single((await w.Service.ListAsync(Project, w.Plant.PlantId))!);
        var edited = await w.Service.UpdateAsync(Project, w.Plant.PlantId, id, new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 2, 2), Caption = "ok" });
        Assert.Equal("ok", edited!.Caption);
        Assert.True(await w.Service.DeleteAsync(Project, w.Plant.PlantId, id));
    }

    [Fact]
    public async Task When_uploads_are_on_the_upload_works()
    {
        var w = await NewAsync(counting: true, uploadsEnabled: true);

        Assert.True((await Send(w, Upload()))!.Created);
    }

    [Fact]
    public void Uploads_are_on_by_default_and_the_option_can_switch_them_off()
    {
        Assert.True(new PhotoOptions().UploadsEnabled);
        Assert.False(new PhotoOptions { UploadsEnabled = false }.UploadsEnabled);
        Assert.Equal(1, new PhotoOptions().MaxDecodesPerUser);
    }

    // ---- one decode at a time per user ----

    [Fact]
    public async Task A_second_upload_while_the_users_decode_is_running_is_429_with_retry_after_and_stores_nothing()
    {
        var gate = new UserDecodeGate();
        var w = await NewAsync(counting: true, gate: gate);
        using var running = gate.TryEnter(User, 1);

        var ex = await Rejects(() => Send(w, Upload()), PedigreeCodes.UploadInProgress, 429);

        Assert.Equal(3, ex.RetryAfterSeconds);
        Assert.Equal(0, w.Counter.Calls);
        Assert.Empty(w.Storage.Objects);
        // Another user is not held up by this one's decode.
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        Assert.True((await w.Service.UploadAsync("p2", "u2", theirs.PlantId, Upload()))!.Created);
    }

    [Fact]
    public async Task The_decode_slot_is_freed_after_every_upload_even_a_refused_one()
    {
        var gate = new UserDecodeGate();
        var w = await NewAsync(gate: gate);

        await Rejects(() => Send(w, Upload(PhotoFixtures.Gif())), PedigreeCodes.InvalidImage, 400);
        Assert.True((await Send(w, Upload()))!.Created);

        using var slot = gate.TryEnter(User, 1); // free again: this would be null if a slot had leaked
        Assert.NotNull(slot);
    }

    [Fact]
    public async Task The_per_user_decode_limit_is_an_option()
    {
        var gate = new UserDecodeGate();
        var w = await NewAsync(counting: true, gate: gate, photoOptions: new PhotoOptions { MaxDecodesPerUser = 2 });
        using var one = gate.TryEnter(User, 2);

        Assert.True((await Send(w, Upload()))!.Created); // one of two slots taken: still room
        using var two = gate.TryEnter(User, 2);
        await Rejects(() => Send(w, Upload()), PedigreeCodes.UploadInProgress, 429);
    }

    [Fact]
    public async Task A_replay_is_not_held_up_by_a_running_decode()
    {
        var gate = new UserDecodeGate();
        var w = await NewAsync(counting: true, gate: gate);
        var id = Guid.NewGuid();
        await Send(w, Upload(photoId: id));
        using var running = gate.TryEnter(User, 1);

        Assert.False((await Send(w, Upload(photoId: id)))!.Created);
    }

    // ---- a fault after the commit never deletes a committed photo's objects ----

    [Fact]
    public async Task A_fault_after_the_commit_keeps_the_row_and_its_objects_and_the_retry_is_a_replay()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        w.Service.AfterCommit = () => throw new InvalidOperationException("late fault");

        await Assert.ThrowsAsync<InvalidOperationException>(() => Send(w, Upload(photoId: id)));

        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        Assert.Equal(2, w.Storage.Objects.Count);
        Assert.Contains(row.ObjectKey, w.Storage.Objects.Keys);
        Assert.Contains(row.ThumbKey, w.Storage.Objects.Keys);
        Assert.Empty(w.Storage.DeletedKeys);

        w.Service.AfterCommit = null;
        var retry = (await Send(w, Upload(photoId: id)))!;
        Assert.False(retry.Created);
        Assert.Equal(2, w.Storage.Objects.Count);
    }

    [Fact]
    public async Task When_another_request_won_with_the_same_photo_id_its_objects_are_never_deleted()
    {
        var w = await NewAsync(counting: true);
        var id = Guid.NewGuid();
        w.Storage.Objects["plant-photos/x/winner.jpg"] = new FakeFileStorage.StoredObject(new byte[] { 1 }, "image/jpeg");
        w.Storage.Objects["plant-photos/x/winner-t.jpg"] = new FakeFileStorage.StoredObject(new byte[] { 1 }, "image/jpeg");
        w.Counter.OnProcess = () =>
        {
            w.Db.PlantPhotos.Add(new PlantPhoto
            {
                ProjectId = Project, PhotoId = id, PlantId = w.Plant.PlantId, TakenOn = new DateOnly(2026, 1, 1),
                ObjectKey = "plant-photos/x/winner.jpg", ThumbKey = "plant-photos/x/winner-t.jpg", Width = 1, Height = 1, Bytes = 1,
            });
            w.Db.SaveChanges();
        };

        Assert.False((await Send(w, Upload(photoId: id)))!.Created);
        await w.DrainAsync();

        Assert.Equal(new[] { "plant-photos/x/winner-t.jpg", "plant-photos/x/winner.jpg" }, w.Storage.Objects.Keys.OrderBy(k => k));
    }

    // ---- replay comes before the trait ----

    [Fact]
    public async Task A_replay_still_answers_200_after_its_trait_was_archived_or_deleted()
    {
        var w = await NewAsync();
        var archived = await w.S.AddTraitAsync(Project, "Leaf", "text");
        var doomed = await w.S.AddTraitAsync(Project, "Fruit", "text");
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        await Send(w, Upload(photoId: first, traitId: archived.Id));
        await Send(w, Upload(photoId: second, traitId: doomed.Id));
        (await w.Db.TraitDefinitions.SingleAsync(t => t.Id == archived.Id)).IsArchived = true;
        await w.Db.SaveChangesAsync();
        await w.S.Traits.DeleteAsync(Project, doomed.Id, confirm: true);

        var a = (await Send(w, Upload(photoId: first, traitId: archived.Id)))!;
        var b = (await Send(w, Upload(photoId: second, traitId: doomed.Id)))!;

        Assert.False(a.Created);
        Assert.False(b.Created);
        Assert.Equal(archived.Id, a.Photo.TraitId);
        Assert.Null(b.Photo.TraitId);
    }

    // ---- the plant may disappear while the picture is processed ----

    [Fact]
    public async Task A_plant_deleted_during_the_decode_is_a_clean_not_found_and_nothing_is_left()
    {
        var w = await NewAsync(counting: true);
        w.Counter.OnProcess = () =>
        {
            // Another request deletes the plant while this picture is being processed.
            var plant = w.Db.ProjectItems.Single(i => i.PlantId == w.Plant.PlantId);
            w.Db.ProjectItems.Remove(plant);
            w.Db.SaveChanges();
        };

        var result = await Send(w, Upload());

        Assert.Null(result);
        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
        await w.DrainAsync();
        Assert.Empty(w.Storage.Objects);
        Assert.Equal(2, w.Storage.DeletedKeys.Count);
    }

    // ---- long ids never make a key too long ----

    [Fact]
    public async Task A_255_character_plant_id_still_gives_keys_under_300_characters()
    {
        var w = await NewAsync();
        var longId = new string('a', 255);
        var template = await w.Db.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == w.Plant.PlantId);
        w.Db.ProjectItems.Add(new ProjectItem
        {
            PlantId = longId, ProjectId = Project, Tag = "LONG-1", PopulationId = template.PopulationId,
        });
        await w.Db.SaveChangesAsync();

        Assert.True((await Send(w, Upload(), plantId: longId))!.Created);

        var row = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        Assert.True(row.ObjectKey.Length < 300 && row.ThumbKey.Length < 300, $"{row.ObjectKey.Length}/{row.ThumbKey.Length}");
        Assert.DoesNotContain(longId, row.ObjectKey);
    }

    [Fact]
    public void A_segment_of_65_characters_is_hashed_and_one_of_64_is_kept()
    {
        Assert.Equal(new string('a', 64), PlantPhotoService.KeySegment(new string('a', 64)));
        Assert.Equal(64, PlantPhotoService.KeySegment(new string('a', 65)).Length);
        Assert.NotEqual(new string('a', 65), PlantPhotoService.KeySegment(new string('a', 65)));
    }
}
