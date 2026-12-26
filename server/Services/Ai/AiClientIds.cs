using System.Security.Cryptography;
using System.Text;

namespace SeedsBank.Server.Services.Ai;

// The ClientId namespace reserved for rows the server writes for the AI worker (step 9, S3).
//
// Offline queue and retry ids share one unique index (project_id, client_id) with the AI rows' deterministic ids.
// A client must never be able to claim, replay or collide with an AI row's id, so the AI ids live in a namespace no
// client uses: UUID version 8 (RFC 9562 "custom"). Browsers make version 4 (random) ids; the observation
// endpoints reject ANY client-supplied id whose version nibble is 8, and the replay lookup ignores ai_suggested rows
// as a second guard.
//
// Format S3 must use (RFC 9562 byte order, big-endian):
//   hash  = SHA-256( UTF-8("ai-obs|" + runId.ToString("N") + "|" + plantId + "|" + traitId) )
//   bytes = first 16 bytes of hash; byte 6 = (byte6 & 0x0F) | 0x80  (version 8); byte 8 = (byte8 & 0x3F) | 0x80  (variant)
//   id    = new Guid(bytes, bigEndian: true)
// The same run, plant and trait always give the same id (a retried item hits the unique index instead of adding a
// second row).
public static class AiClientIds
{
    private const int Version = 8;

    public static Guid For(Guid runId, string plantId, int traitId)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"ai-obs|{runId:N}|{plantId}|{traitId}"));
        var bytes = hash.AsSpan(0, 16).ToArray();
        bytes[6] = (byte)((bytes[6] & 0x0F) | (Version << 4));
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes, bigEndian: true);
    }

    // True for every id in the reserved namespace (any version-8 UUID).
    public static bool IsReserved(Guid id) => (id.ToByteArray(bigEndian: true)[6] >> 4) == Version;
}
