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

    public static string UrlFor(string key) => $"https://storage.test/bucket/{key}?signature=x";

    public async Task UploadAsync(string key, Stream content, string contentType, CancellationToken ct = default)
    {
        if (FailUploadWhen?.Invoke(key) == true) throw new IOException("storage is down");
        using var copy = new MemoryStream();
        await content.CopyToAsync(copy, ct);
        lock (Objects) Objects[key] = new StoredObject(copy.ToArray(), contentType);
    }

    public Task<string> GetReadUrlAsync(string key, TimeSpan lifetime)
    {
        LastUrlLifetime = lifetime;
        return Task.FromResult(UrlFor(key));
    }

    public Task DeleteAsync(string key, CancellationToken ct = default)
    {
        if (FailDeletes) throw new IOException("storage is down");
        lock (Objects)
        {
            Objects.Remove(key);
            DeletedKeys.Add(key);
        }
        return Task.CompletedTask;
    }
}
