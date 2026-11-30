using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

[Table("users")]
public class User
{
    [Key]
    [Column("userId")]
    [DatabaseGenerated(DatabaseGeneratedOption.None)]
    public string UserId { get; set; } = null!;

    [Column("userName")]
    public string? UserName { get; set; }

    [Column("email")]
    public string Email { get; set; } = null!;

    [Column("password")]
    public string Password { get; set; } = null!;

    [Column("isAdmin")]
    public bool IsAdmin { get; set; }

    // Random value carried in every JWT. Rotating it (password change) makes all earlier tokens invalid.
    [Column("securityStamp")]
    [MaxLength(64)]
    public string SecurityStamp { get; set; } = NewSecurityStamp();

    public static string NewSecurityStamp() =>
        Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16));

    // Server-made account id: 128 random bits, url-safe, 22 characters of [A-Za-z0-9_-].
    public static string NewUserId() =>
        Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
