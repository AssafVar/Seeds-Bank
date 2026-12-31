using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Options;

namespace SeedsBank.Server.Storage;

/// <summary>Private object storage. Swap providers (SeaweedFS, Cloudflare R2, S3) through configuration only.</summary>
public interface IFileStorage
{
    Task UploadAsync(string key, Stream content, string contentType, CancellationToken ct = default);

    /// <summary>
    /// Short-lived signed URL the browser can show inline (e.g. in an &lt;img&gt;). With contentType the link pins
    /// the response's Content-Type (and shows it inline) whatever the object's own metadata says.
    /// </summary>
    Task<string> GetReadUrlAsync(string key, TimeSpan lifetime, string? contentType = null);

    Task DeleteAsync(string key, CancellationToken ct = default);

    /// <summary>A direct existence check (HEAD) of one object. False only when the storage says it is not there; any other failure throws.</summary>
    Task<bool> ExistsAsync(string key, CancellationToken ct = default);

    /// <summary>
    /// Opens one object for reading. The caller disposes the stream (that also releases the storage connection) and
    /// must cap how much it reads. Throws FileNotFoundException when the storage says the object is not there; any
    /// other failure throws.
    /// </summary>
    Task<Stream> OpenReadAsync(string key, CancellationToken ct = default);

    /// <summary>Every object whose key starts with prefix, in key order, across all pages of the listing.</summary>
    IAsyncEnumerable<StoredObjectInfo> ListAsync(string prefix, CancellationToken ct = default);
}

/// <summary>An object as a listing reports it. LastModified is UTC.</summary>
public sealed record StoredObjectInfo(string Key, DateTime LastModified);

public class StorageOptions
{
    public const string SectionName = "Storage";

    public string ServiceUrl { get; set; } = "";
    public string Bucket { get; set; } = "";
    public string AccessKey { get; set; } = "";
    public string SecretKey { get; set; } = "";

    /// <summary>"us-east-1" for local SeaweedFS, "auto" for Cloudflare R2.</summary>
    public string Region { get; set; } = "us-east-1";

    /// <summary>Origin browsers load stored files from (scheme://host[:port]); added to the CSP's img-src.</summary>
    public string? PublicOrigin { get; set; }

    /// <summary>Development only: create the bucket on startup. Production buckets are created once, by hand, as private.</summary>
    public bool CreateBucketIfMissing { get; set; }
}

public class S3FileStorage(IAmazonS3 s3, IOptions<StorageOptions> storageOptions) : IFileStorage
{
    private readonly StorageOptions options = storageOptions.Value;

    public async Task UploadAsync(string key, Stream content, string contentType, CancellationToken ct = default)
    {
        await s3.PutObjectAsync(new PutObjectRequest
        {
            BucketName = options.Bucket,
            Key = key,
            InputStream = content,
            ContentType = contentType,
        }, ct);
    }

    public Task<string> GetReadUrlAsync(string key, TimeSpan lifetime, string? contentType = null)
    {
        var request = new GetPreSignedUrlRequest
        {
            BucketName = options.Bucket,
            Key = key,
            Verb = HttpVerb.GET,
            Expires = DateTime.UtcNow.Add(lifetime),
            // The SDK signs https:// URLs by default; follow the configured endpoint (plain http for local dev).
            Protocol = options.ServiceUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ? Protocol.HTTP : Protocol.HTTPS,
        };
        if (contentType is not null)
        {
            // Signed into the link: the bucket answers with this type and shows it inline, nothing else.
            request.ResponseHeaderOverrides.ContentType = contentType;
            request.ResponseHeaderOverrides.ContentDisposition = "inline";
        }
        return s3.GetPreSignedURLAsync(request);
    }

    public async Task DeleteAsync(string key, CancellationToken ct = default) =>
        await s3.DeleteObjectAsync(options.Bucket, key, ct);

    public async Task<bool> ExistsAsync(string key, CancellationToken ct = default)
    {
        try
        {
            await s3.GetObjectMetadataAsync(options.Bucket, key, ct);
            return true;
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            return false;
        }
    }

    public async Task<Stream> OpenReadAsync(string key, CancellationToken ct = default)
    {
        try
        {
            var response = await s3.GetObjectAsync(options.Bucket, key, ct);
            return new ResponseStream(response);
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            throw new FileNotFoundException("The object is not in the storage.");
        }
    }

    // Disposing the stream also disposes the response, which returns the HTTP connection.
    private sealed class ResponseStream(GetObjectResponse response) : Stream
    {
        private readonly Stream inner = response.ResponseStream;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => inner.ReadAsync(buffer, cancellationToken);
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => inner.ReadAsync(buffer, offset, count, cancellationToken);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                inner.Dispose();
                response.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    public async IAsyncEnumerable<StoredObjectInfo> ListAsync(
        string prefix, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        string? token = null;
        do
        {
            var page = await s3.ListObjectsV2Async(new ListObjectsV2Request
            {
                BucketName = options.Bucket,
                Prefix = prefix,
                ContinuationToken = token,
            }, ct);
            foreach (var o in page.S3Objects ?? [])
            {
                yield return new StoredObjectInfo(o.Key, DateTime.SpecifyKind(o.LastModified ?? DateTime.UtcNow, DateTimeKind.Utc));
            }
            if (page.IsTruncated == true && string.IsNullOrEmpty(page.NextContinuationToken))
            {
                // More pages are promised but there is no way to get them: the listing is incomplete.
                // Never let it pass for a complete one (callers treat the failure as "do not trust this listing").
                throw new InvalidOperationException("The storage listing was cut short (truncated without a continuation token).");
            }
            token = page.IsTruncated == true ? page.NextContinuationToken : null;
        } while (token is not null);
    }
}
