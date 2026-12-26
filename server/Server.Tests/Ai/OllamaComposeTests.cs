namespace SeedsBank.Server.Tests.Ai;

// R-S1-3: Ollama has no login, so compose must never publish it beyond 127.0.0.1.
public class OllamaComposeTests
{
    private static string[] ComposeLines()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "docker-compose.yml"))) dir = dir.Parent;
        Assert.NotNull(dir);
        return File.ReadAllLines(Path.Combine(dir.FullName, "docker-compose.yml"));
    }

    // Lines of one top-level service (two-space indent), comments removed.
    private static List<string> Service(string name)
    {
        var lines = ComposeLines().Select(l => l.TrimEnd()).ToList();
        var start = lines.FindIndex(l => l == $"  {name}:");
        Assert.True(start >= 0, $"service {name} not found");
        var block = new List<string>();
        for (var i = start + 1; i < lines.Count; i++)
        {
            var l = lines[i];
            if (l.Length > 0 && !l.StartsWith("    ") && !l.TrimStart().StartsWith('#')) break;
            if (!l.TrimStart().StartsWith('#')) block.Add(l);
        }
        return block;
    }

    // Every "- item" under "ports:", quotes removed, so quoted and unquoted mappings are both checked.
    internal static List<string> PortItems(List<string> service)
    {
        var items = new List<string>();
        var inPorts = false;
        foreach (var raw in service)
        {
            var t = raw.Trim();
            if (t == "ports:") { inPorts = true; continue; }
            if (!inPorts) continue;
            if (t.StartsWith("- ")) items.Add(t[2..].Trim().Trim('"', '\''));
            else if (t.Length > 0) inPorts = false;
        }
        return items;
    }

    [Theory]
    [InlineData("      - 0.0.0.0:11435:11434", false)]
    [InlineData("      - 11435:11434", false)]
    [InlineData("      - \"11435:11434\"", false)]
    [InlineData("      - '11435:11434'", false)]
    [InlineData("      - \"127.0.0.1:11435:11434\"", true)]
    [InlineData("      - 127.0.0.1:11435:11434", true)]
    public void The_port_check_catches_quoted_and_unquoted_mappings(string line, bool safe)
    {
        var items = PortItems(new List<string> { "    ports:", line });
        Assert.Single(items);
        Assert.Equal(safe, items[0].StartsWith("127.0.0.1:"));
    }

    [Fact]
    public void The_ollama_service_is_opt_in_and_only_ever_binds_to_loopback()
    {
        var ollama = Service("ollama");
        Assert.Contains(ollama, l => l.Trim() == "profiles: [\"ai\"]");

        var ports = PortItems(ollama);
        Assert.NotEmpty(ports);
        Assert.All(ports, p => Assert.StartsWith("127.0.0.1:", p));
    }

    [Fact]
    public void No_compose_port_that_mentions_ollamas_ports_is_published_without_127_0_0_1()
    {
        var all = ComposeLines().Where(l => !l.TrimStart().StartsWith('#'));
        var mapped = all.Where(l => l.Contains("11434") || l.Contains("11435")).Where(l => l.Contains(':')).ToList();
        Assert.All(mapped.Where(l => l.TrimStart().StartsWith("- \"")), l => Assert.Contains("127.0.0.1:", l));
        Assert.DoesNotContain(all, l => l.Contains("0.0.0.0"));
        Assert.DoesNotContain(all, l => l.TrimStart().StartsWith("network_mode") && l.Contains("host"));
    }

    [Fact]
    public void The_pull_helper_has_its_own_profile_and_a_pinned_image()
    {
        var pull = Service("ollama-pull");
        Assert.Contains(pull, l => l.Trim() == "profiles: [\"ai-pull\"]");
        Assert.Contains(pull, l => l.Contains("qwen3-vl:4b-instruct"));
        // The documented command must start the ollama service too (the pull container depends on it).
        var readme = File.ReadAllText(Path.Combine(RepoRoot(), "README.md"));
        Assert.Contains("--profile ai --profile ai-pull run --rm ollama-pull", readme);
        Assert.Contains(ComposeLines(), l => l.Contains("--profile ai --profile ai-pull run --rm ollama-pull"));
        Assert.DoesNotContain(Service("ollama"), l => l.Contains("image:") && (l.Contains(":latest") || !l.Contains(':', StringComparison.Ordinal)));
        Assert.DoesNotContain(pull, l => l.Contains("ports:"));
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "README.md"))) dir = dir.Parent;
        return dir!.FullName;
    }

    [Fact]
    public void The_readme_warns_that_ollama_has_no_login_and_must_not_be_published()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "README.md"))) dir = dir.Parent;
        var readme = File.ReadAllText(Path.Combine(dir!.FullName, "README.md"));

        Assert.Contains("## AI (optional)", readme);
        Assert.Contains("Ollama has no login", readme);
        Assert.Contains("Never publish port 11434", readme);
        Assert.Contains("/api/pull", readme);
        Assert.Contains("/api/delete", readme);
        Assert.Contains("OLLAMA_HOST=0.0.0.0", readme);
        Assert.Contains("never allows http", readme);
    }
}
