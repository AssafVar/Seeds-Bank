using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

// No user id on purpose: the account is always the caller's own (the token's userId claim).
public class ChangePasswordRequest
{
    [Required]
    [MaxLength(1024)]
    public string CurrentPassword { get; set; } = null!;

    [Required]
    [MinLength(8)]
    [MaxUtf8Bytes]
    public string NewPassword { get; set; } = null!;
}
