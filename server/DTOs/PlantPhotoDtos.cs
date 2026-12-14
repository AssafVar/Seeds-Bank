using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// A plant photo as the client sees it. No storage keys. Url (the display
// picture) and ThumbUrl are signed links that stop working at UrlExpiresAt
// (60 seconds after they were issued); they are made for each answer, never
// stored, and the answer is never cached (Cache-Control: no-store).
public class PlantPhotoDto
{
    public Guid PhotoId { get; set; }
    public string PlantId { get; set; } = null!;
    public DateOnly TakenOn { get; set; }
    public string? Caption { get; set; }
    public int? TraitId { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public int Bytes { get; set; }
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
    public string Url { get; set; } = null!;
    public string ThumbUrl { get; set; } = null!;
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime UrlExpiresAt { get; set; }
}

// Links for many photos of one project at once (the pictures of the plants on screen).
public class PhotoUrlsRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(60)]
    public Guid[]? PhotoIds { get; set; }

    // thumb | display
    [Required]
    [AllowedValues("thumb", "display")]
    public string? Size { get; set; }
}

public class PhotoUrlDto
{
    public Guid PhotoId { get; set; }
    public string Url { get; set; } = null!;
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime ExpiresAt { get; set; }
}

public class PhotoUrlsResponse
{
    public List<PhotoUrlDto> Items { get; set; } = new();
}

// multipart/form-data. PhotoId is chosen by the client so a retry is
// recognised. The file's name and content type are never read.
public class UploadPlantPhotoRequest
{
    [Required]
    public IFormFile? File { get; set; }

    [Required]
    public Guid PhotoId { get; set; }

    public DateOnly? TakenOn { get; set; }

    [StringLength(200)]
    public string? Caption { get; set; }

    public int? TraitId { get; set; }
}

// Full replace of the three editable fields: TraitId null unlinks.
public class UpdatePlantPhotoRequest
{
    [Required]
    public DateOnly? TakenOn { get; set; }

    [StringLength(200)]
    public string? Caption { get; set; }

    public int? TraitId { get; set; }
}
