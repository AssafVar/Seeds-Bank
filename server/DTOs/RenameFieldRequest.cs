using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class RenameFieldRequest
{
    [Required]
    [StringLength(100)]
    public string Name { get; set; } = null!;
}
