using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Tests;

// In-memory stand-in for object storage, shared by the service tests.
public class FakeFileStorage : IFileStorage
{
    public record StoredObject(byte[] Bytes, string ContentType);

    public Dictionary<string, StoredObject> Objects { get; } = new();
    public bool FailDeletes { get; set; }

    // Throws on an upload whose key matches (to play a storage outage part-way through a photo).
    public Func<string, bool>? FailUploadWhen { get; set; }
    public List<string> DeletedKeys { get; } = new();
    public TimeSpan? LastUrlLifetime { get; private set; }
    public string? LastUrlContentType { get; private set; }
    public List<string> UrlKeys { get; } = new();

    // When each object was stored (what a bucket listing reports). Tests set an old time to age an object.
    public Func<DateTime> Clock { get; set; } = () => DateTime.UtcNow;
    public Dictionary<string, DateTime> Modified { get; } = new();
    public bool FailList { get; set; }
    // The listing ends the way a truncated S3 page without a token does: after this many keys it throws.
    public int? CutListingAfter { get; set; }
    // Keys the listing leaves out although they exist (a stale or partial listing); ExistsAsync still sees them.
    public HashSet<string> HiddenFromListing { get; } = new();
    public bool FailExists { get; set; }
    // Runs inside DeleteAsync, to play another worker that got there first.
    public Action<string>? OnDelete { get; set; }
    public List<string> ExistsChecked { get; } = new();

    public static string UrlFor(string key) => $"https://storage.test/bucket/{key}?signature=x";

    public async Task UploadAsync(string key, Stream content, string contentType, CancellationToken ct = default)
    {
        if (FailUploadWhen?.Invoke(key) == true) throw new IOException("storage is down");
        using var copy = new MemoryStream();
        await content.CopyToAsync(copy, ct);
        lock (Objects)
        {
            Objects[key] = new StoredObject(copy.ToArray(), contentType);
            Modified[key] = Clock();
        }
    }

    public Task<string> GetReadUrlAsync(string key, TimeSpan lifetime, string? contentType = null)
    {
        LastUrlLifetime = lifetime;
        LastUrlContentType = contentType;
        lock (Objects) UrlKeys.Add(key);
        return Task.FromResult(UrlFor(key));
    }

    public Task DeleteAsync(string key, CancellationToken ct = default)
    {
        if (FailDeletes) throw new IOException("storage is down");
        OnDelete?.Invoke(key);
        lock (Objects)
        {
            Objects.Remove(key);
            DeletedKeys.Add(key);
        }
        return Task.CompletedTask;
    }

    public Task<bool> ExistsAsync(string key, CancellationToken ct = default)
    {
        if (FailExists) throw new IOException("storage is down");
        lock (Objects)
        {
            ExistsChecked.Add(key);
            return Task.FromResult(Objects.ContainsKey(key));
        }
    }

    // Keys opened for reading, and a switch to play an outage.
    public List<string> OpenedKeys { get; } = new();
    public bool FailOpen { get; set; }

    public Task<Stream> OpenReadAsync(string key, CancellationToken ct = default)
    {
        if (FailOpen) throw new IOException("storage is down");
        lock (Objects)
        {
            OpenedKeys.Add(key);
            if (!Objects.TryGetValue(key, out var stored)) throw new FileNotFoundException("The object is not in the storage.");
            return Task.FromResult<Stream>(new MemoryStream(stored.Bytes, writable: false));
        }
    }

    public async IAsyncEnumerable<StoredObjectInfo> ListAsync(
        string prefix, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        if (FailList) throw new IOException("storage is down");
        List<StoredObjectInfo> snapshot;
        lock (Objects)
        {
            snapshot = Objects.Keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal) && !HiddenFromListing.Contains(k)).OrderBy(k => k, StringComparer.Ordinal)
                .Select(k => new StoredObjectInfo(k, Modified.GetValueOrDefault(k, DateTime.UtcNow))).ToList();
        }
        var sent = 0;
        foreach (var o in snapshot)
        {
            if (CutListingAfter is { } cut && sent >= cut) throw new InvalidOperationException("listing cut short");
            await Task.Yield();
            sent++;
            yield return o;
        }
    }
}
