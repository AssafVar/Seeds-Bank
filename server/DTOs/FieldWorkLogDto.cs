using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

public class FieldWorkLogDto
{
    public int Id { get; set; }
    public int FieldId { get; set; }
    public int WorkerId { get; set; }
    // The log's own field (a sub-field's name when logged on a sub-field).
    public string FieldName { get; set; } = null!;
    public string WorkerName { get; set; } = null!;
    public DateTime WorkDate { get; set; }
    public double HoursWorked { get; set; }
    public double HourlyRateAtEntry { get; set; }
    public double Cost { get; set; }
    public string? Note { get; set; }
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
}
