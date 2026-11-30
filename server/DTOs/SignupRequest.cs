using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

// There is no UserId: the server makes it. A "userId" in the body is ignored.
public class SignupRequest
{
    [MaxLength(UserNameRules.MaxLength)]
    [NoControlCharacters]
    public string? UserName { get; set; }

    [Required]
    [EmailAddress]
    [MaxLength(254)]
    public string Email { get; set; } = null!;

    [Required]
    [MinLength(8)]
    [MaxUtf8Bytes]
    public string Password { get; set; } = null!;
}
