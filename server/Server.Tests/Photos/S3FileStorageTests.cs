using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Tests.Photos;

// The S3 adapter's two safety behaviours, on a mocked client: a cut-short listing is an error, and "exists" is
// false only for a real 404.
public class S3FileStorageTests
{
    private static (S3FileStorage Storage, Mock<IAmazonS3> S3) Make()
    {
        var s3 = new Mock<IAmazonS3>();
        return (new S3FileStorage(s3.Object, Options.Create(new StorageOptions { Bucket = "b", ServiceUrl = "https://s.test" })), s3);
    }

    private static async Task<List<StoredObjectInfo>> All(S3FileStorage storage)
    {
        var list = new List<StoredObjectInfo>();
        await foreach (var o in storage.ListAsync("plant-photos/")) list.Add(o);
        return list;
    }

    [Fact]
    public async Task A_listing_follows_the_continuation_token_across_pages()
    {
        var (storage, s3) = Make();
        s3.SetupSequence(x => x.ListObjectsV2Async(It.IsAny<ListObjectsV2Request>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ListObjectsV2Response { IsTruncated = true, NextContinuationToken = "t1", S3Objects = new() { new S3Object { Key = "a", LastModified = DateTime.UtcNow } } })
            .ReturnsAsync(new ListObjectsV2Response { IsTruncated = false, S3Objects = new() { new S3Object { Key = "b", LastModified = DateTime.UtcNow } } });

        Assert.Equal(new[] { "a", "b" }, (await All(storage)).Select(o => o.Key));
    }

    [Fact]
    public async Task A_page_that_says_truncated_but_has_no_token_is_an_error_and_never_a_complete_listing()
    {
        var (storage, s3) = Make();
        s3.Setup(x => x.ListObjectsV2Async(It.IsAny<ListObjectsV2Request>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ListObjectsV2Response { IsTruncated = true, NextContinuationToken = null, S3Objects = new() { new S3Object { Key = "a", LastModified = DateTime.UtcNow } } });

        await Assert.ThrowsAsync<InvalidOperationException>(() => All(storage));
    }

    [Fact]
    public async Task Exists_is_true_for_an_object_false_for_a_404_and_an_error_for_anything_else()
    {
        var (storage, s3) = Make();
        s3.Setup(x => x.GetObjectMetadataAsync("b", "here", It.IsAny<CancellationToken>())).ReturnsAsync(new GetObjectMetadataResponse());
        s3.Setup(x => x.GetObjectMetadataAsync("b", "gone", It.IsAny<CancellationToken>()))
            .ThrowsAsync(new AmazonS3Exception("nope") { StatusCode = System.Net.HttpStatusCode.NotFound });
        s3.Setup(x => x.GetObjectMetadataAsync("b", "denied", It.IsAny<CancellationToken>()))
            .ThrowsAsync(new AmazonS3Exception("denied") { StatusCode = System.Net.HttpStatusCode.Forbidden });

        Assert.True(await storage.ExistsAsync("here"));
        Assert.False(await storage.ExistsAsync("gone"));
        await Assert.ThrowsAsync<AmazonS3Exception>(() => storage.ExistsAsync("denied"));
    }
}
