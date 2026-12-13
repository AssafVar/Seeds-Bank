using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// A plant photo as the client sees it. No storage keys and no links: the
// bytes are not part of this answer.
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
