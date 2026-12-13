namespace SeedsBank.Server.Services.Photos;

// How many of one user's pictures are being decoded right now. A decode is the
// expensive step, so a user (or a stolen token) cannot run more than the limit
// at once; the next upload is refused with 429 + Retry-After, never queued.
public sealed class UserDecodeGate
{
    private readonly Dictionary<string, int> _running = new(StringComparer.Ordinal);

    // A slot to dispose when the decode ends, or null when the user is at the limit.
    public IDisposable? TryEnter(string userId, int limit)
    {
        lock (_running)
        {
            var now = _running.GetValueOrDefault(userId);
            if (now >= Math.Max(1, limit)) return null;
            _running[userId] = now + 1;
        }
        return new Slot(this, userId);
    }

    private void Leave(string userId)
    {
        lock (_running)
        {
            var now = _running.GetValueOrDefault(userId) - 1;
            if (now <= 0) _running.Remove(userId);
            else _running[userId] = now;
        }
    }

    private sealed class Slot(UserDecodeGate gate, string userId) : IDisposable
    {
        private int _released;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0) gate.Leave(userId);
        }
    }
}
