using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class FieldWorkLogRequest
{
    public int WorkerId { get; set; }

    // Checked in the service: 2000-01-01 up to one year from today.
    public DateTime WorkDate { get; set; }

    [Range(0.01, 24)]
    public double HoursWorked { get; set; }

    [StringLength(500)]
    public string? Note { get; set; }
}
