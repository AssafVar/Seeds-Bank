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

    // The breeder's agreement to let the AI look at their plant photos (step 9). All three are null until they
    // agree and again after they withdraw. The notice id ties the consent to what the notice said (version +
    // where the model runs), so a changed provider or host list asks again.
    [Column("ai_consent_at")]
    public DateTime? AiConsentAt { get; set; }

    [Column("ai_consent_version")]
    public short? AiConsentVersion { get; set; }

    [Column("ai_consent_notice")]
    [MaxLength(64)]
    public string? AiConsentNotice { get; set; }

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
