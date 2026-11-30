using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class UpdateProfileRequest
{
    [MaxLength(UserNameRules.MaxLength)]
    [NoControlCharacters]
    public string? UserName { get; set; }
}
