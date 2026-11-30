using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class UpdateSiteContentRequest
{
    public string? Description { get; set; }
    public string? ContactEmail { get; set; }
    public string? ContactPhone { get; set; }
    public string? ContactAddress { get; set; }
    [StringLength(300)]
    [VideoEmbedUrl]
    public string? VideoUrl { get; set; }
}
