namespace SeedsBank.Server.DTOs;

public class FieldDetailDto
{
    public string ProjectName { get; set; } = null!;
    public FieldDto Field { get; set; } = null!;

    // The field's direct sub-fields; empty for a sub-field or a leaf field.
    public List<FieldDto> SubFields { get; set; } = new();
}
