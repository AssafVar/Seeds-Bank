namespace SeedsBank.Server.DTOs;

// GET api/ai/status. Booleans and numbers only: no host, version or model list. The consent fields stay false /
// null until the consent step lands.
public class AiStatusDto
{
    public bool Enabled { get; set; }
    public bool Reachable { get; set; }
    public bool Consent { get; set; }
    public int? ConsentVersion { get; set; }
    public int RequiredVersion { get; set; }
    public int DailyLimit { get; set; }
    public int UsedToday { get; set; }
    public DateTime ResetsAt { get; set; }
}
