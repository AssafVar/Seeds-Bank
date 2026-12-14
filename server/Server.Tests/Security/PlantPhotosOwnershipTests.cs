using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Photos;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B uses A's plant and photo ids with B's own projects. A's photos must not change or show up,
// and every answer is the one for an id that does not exist. (Wrong userId, foreign project, admin and
// signed-out on every route: RouteSweepTests.)
public class PlantPhotosOwnershipTests
{
    private static UploadPlantPhotoRequest Upload(Guid? id = null, string? caption = null)
    {
        var bytes = PhotoFixtures.Jpeg();
        return new UploadPlantPhotoRequest
        {
            File = new Microsoft.AspNetCore.Http.FormFile(new MemoryStream(bytes), 0, bytes.Length, "file", "a.jpg"),
            PhotoId = id ?? Guid.NewGuid(),
            Caption = caption,
        };
    }

    private sealed record World(TwoUsers T, Guid APhoto);

    private static async Task<World> NewAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var photo = (await t.S.Photos.UploadAsync(TwoUsers.ProjectA, TwoUsers.UserA, t.AMother.PlantId, Upload(caption: "A's secret")))!.Photo;
        return new World(t, photo.PhotoId);
    }

    private static async Task<string> SnapshotAsync(TwoUsers t) =>
        System.Text.Json.JsonSerializer.Serialize(new
        {
            Photos = await t.S.Db.PlantPhotos.AsNoTracking().OrderBy(p => p.PhotoId).ToListAsync(),
            Objects = t.S.Storage.Objects.Keys.OrderBy(k => k).ToList(),
        });

    [Fact]
    public async Task B_cannot_read_edit_or_delete_As_photo_through_any_of_B_plants_or_projects()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var before = await SnapshotAsync(w.T);
        var edit = new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 1, 1), Caption = "hijacked" };

        foreach (var (project, plant) in new[]
        {
            (TwoUsers.ProjectB, w.T.AMother.PlantId),        // A's plant id in B's project
            (TwoUsers.ProjectB, w.T.B1.PlantId),             // B's own plant, A's photo id
            (TwoUsers.ProjectB2, w.T.B2Founder.PlantId),
            (TwoUsers.ProjectA, w.T.AFather.PlantId),        // even A's own project: the wrong plant of A's
        })
        {
            Assert.Null(await s.Photos.UpdateAsync(project, plant, w.APhoto, edit));
            Assert.False(await s.Photos.DeleteAsync(project, plant, w.APhoto));
        }
        Assert.Null(await s.Photos.ListAsync(TwoUsers.ProjectB, w.T.AMother.PlantId));
        Assert.Empty((await s.Photos.ListAsync(TwoUsers.ProjectB, w.T.B1.PlantId))!);

        Assert.Equal(before, await SnapshotAsync(w.T));
    }

    [Fact]
    public async Task B_cannot_upload_to_As_plant_and_nothing_reaches_storage()
    {
        var w = await NewAsync();
        var before = await SnapshotAsync(w.T);

        Assert.Null(await w.T.S.Photos.UploadAsync(TwoUsers.ProjectB, TwoUsers.UserB, w.T.AMother.PlantId, Upload()));

        Assert.Equal(before, await SnapshotAsync(w.T));
    }

    [Fact]
    public async Task B_using_As_photo_id_gets_a_new_photo_of_their_own_and_A_is_untouched()
    {
        var w = await NewAsync();

        var mine = (await w.T.S.Photos.UploadAsync(TwoUsers.ProjectB, TwoUsers.UserB, w.T.B1.PlantId, Upload(w.APhoto, "B's")))!;

        Assert.True(mine.Created);
        Assert.Equal("B's", mine.Photo.Caption);
        var a = (await w.T.S.Photos.ListAsync(TwoUsers.ProjectA, w.T.AMother.PlantId))!;
        Assert.Equal("A's secret", Assert.Single(a).Caption);
        // B's photo is under B's folder.
        var row = await w.T.S.Db.PlantPhotos.AsNoTracking().SingleAsync(p => p.ProjectId == TwoUsers.ProjectB);
        Assert.StartsWith($"plant-photos/{TwoUsers.UserB}/", row.ObjectKey);
    }

    [Fact]
    public async Task B_cannot_link_a_photo_to_As_trait()
    {
        var w = await NewAsync();
        var bPhoto = (await w.T.S.Photos.UploadAsync(TwoUsers.ProjectB, TwoUsers.UserB, w.T.B1.PlantId, Upload()))!.Photo;

        await TestServices.Rejects(() => w.T.S.Photos.UploadAsync(TwoUsers.ProjectB, TwoUsers.UserB, w.T.B1.PlantId,
            new UploadPlantPhotoRequest { File = Upload().File, PhotoId = Guid.NewGuid(), TraitId = w.T.ATrait.Id }), PedigreeCodes.TraitNotFound, 404);
        await TestServices.Rejects(() => w.T.S.Photos.UpdateAsync(TwoUsers.ProjectB, w.T.B1.PlantId, bPhoto.PhotoId,
            new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 1, 1), TraitId = w.T.ATrait.Id }), PedigreeCodes.TraitNotFound, 404);
    }

    [Fact]
    public async Task B_cannot_use_up_As_quota_and_As_quota_does_not_limit_B()
    {
        var t = await TwoUsers.CreateAsync(new PedigreeOptions { MaxPhotosPerAccount = 1, MaxPhotosPerProject = 1 });
        await t.S.Photos.UploadAsync(TwoUsers.ProjectA, TwoUsers.UserA, t.AMother.PlantId, Upload());

        await TestServices.Rejects(() => t.S.Photos.UploadAsync(TwoUsers.ProjectA, TwoUsers.UserA, t.AFather.PlantId, Upload()), PedigreeCodes.QuotaExceeded);
        Assert.True((await t.S.Photos.UploadAsync(TwoUsers.ProjectB, TwoUsers.UserB, t.B1.PlantId, Upload()))!.Created);
    }

    [Fact]
    public async Task B_cannot_get_As_photo_or_its_links_through_any_of_B_plants_or_projects()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var before = await SnapshotAsync(w.T);
        s.Storage.UrlKeys.Clear();

        foreach (var (project, plant) in new[]
        {
            (TwoUsers.ProjectB, w.T.AMother.PlantId),
            (TwoUsers.ProjectB, w.T.B1.PlantId),
            (TwoUsers.ProjectB2, w.T.B2Founder.PlantId),
            (TwoUsers.ProjectA, w.T.AFather.PlantId),
        })
        {
            Assert.Null(await s.Photos.GetAsync(project, plant, w.APhoto));
        }

        Assert.Empty(s.Storage.UrlKeys); // no link was ever made for A's picture
        Assert.Equal(before, await SnapshotAsync(w.T));
    }

    [Fact]
    public async Task B_asking_for_As_photo_id_in_a_batch_gets_nothing_and_the_same_answer_as_for_an_id_that_does_not_exist()
    {
        var w = await NewAsync();
        var s = w.T.S;
        s.Storage.UrlKeys.Clear();

        var withA = await s.Photos.GetUrlsAsync(TwoUsers.ProjectB, new PhotoUrlsRequest { PhotoIds = new[] { w.APhoto }, Size = "display" });
        var made = await s.Photos.GetUrlsAsync(TwoUsers.ProjectB, new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "display" });
        var otherProject = await s.Photos.GetUrlsAsync(TwoUsers.ProjectB2, new PhotoUrlsRequest { PhotoIds = new[] { w.APhoto }, Size = "thumb" });

        Assert.Empty(withA.Items);
        Assert.Empty(made.Items);
        Assert.Empty(otherProject.Items);
        Assert.Empty(s.Storage.UrlKeys);
        // A's own project does get the link, so the omission above is about ownership and not a broken id.
        Assert.Single((await s.Photos.GetUrlsAsync(TwoUsers.ProjectA, new PhotoUrlsRequest { PhotoIds = new[] { w.APhoto }, Size = "display" })).Items);
    }

    [Fact]
    public async Task A_plants_photo_count_and_cover_are_only_ever_A_s_own()
    {
        var w = await NewAsync();

        var b = await w.T.S.Plants.GetPlantsAsync(TwoUsers.ProjectB, new PlantListQuery { PageSize = 100 });

        Assert.All(b.Items, p => { Assert.Equal(0, p.PhotoCount); Assert.Null(p.CoverPhotoId); });
        var a = await w.T.S.Plants.GetPlantAsync(TwoUsers.ProjectA, w.T.AMother.PlantId);
        Assert.Equal((1, (Guid?)w.APhoto), (a!.PhotoCount, a.CoverPhotoId));
    }
}
