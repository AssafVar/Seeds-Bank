using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class DeleteAccountRequest
{
    [Required]
    [MaxLength(1024)]
    public string Password { get; set; } = null!;
}
