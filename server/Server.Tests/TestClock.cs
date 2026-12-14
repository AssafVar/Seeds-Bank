namespace SeedsBank.Server.Tests;

// The real time plus an offset the test can move forward, to age rows and objects without waiting.
public sealed class TestClock : TimeProvider
{
    public TimeSpan Offset { get; private set; }

    public void Advance(TimeSpan by) => Offset += by;

    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow + Offset;
}
