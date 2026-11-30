namespace SeedsBank.Server.DTOs;

// One page of a field's work-log journal. The totals cover every matching
// log, not just this page.
public class WorkLogPageDto : PagedResultDto<FieldWorkLogDto>
{
    public double TotalHours { get; set; }
    public double TotalCost { get; set; }
}
