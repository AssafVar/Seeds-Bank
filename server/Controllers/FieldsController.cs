using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/fields")]
public class FieldsController : OwnedResourceControllerBase
{
    private readonly IFieldService _fieldService;
    private readonly IFieldWorkLogService _fieldWorkLogService;

    public FieldsController(IFieldService fieldService, IFieldWorkLogService fieldWorkLogService, IProjectsService projectsService)
        : base(projectsService)
    {
        _fieldService = fieldService;
        _fieldWorkLogService = fieldWorkLogService;
    }

    [HttpGet]
    public async Task<IActionResult> GetFields(string userId, string projectId, [FromQuery] int page = 1, [FromQuery] int pageSize = 12)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var fields = await _fieldService.GetByProjectAsync(projectId, page, pageSize);
        return Ok(fields);
    }

    [HttpGet("{fieldId}")]
    public async Task<IActionResult> GetField(string userId, string projectId, int fieldId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var detail = await _fieldService.GetDetailAsync(projectId, fieldId);
        return detail is null ? NotFound() : Ok(detail);
    }

    [HttpPost]
    public async Task<IActionResult> CreateField(string userId, string projectId, FieldRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        try
        {
            var field = await _fieldService.CreateAsync(projectId, request);
            return Ok(field);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPut("{fieldId}/name")]
    public async Task<IActionResult> RenameField(string userId, string projectId, int fieldId, RenameFieldRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        try
        {
            var field = await _fieldService.RenameAsync(projectId, fieldId, request.Name);
            return field is null ? NotFound() : Ok(field);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPut("{fieldId}/geometry")]
    public async Task<IActionResult> UpdateFieldGeometry(string userId, string projectId, int fieldId, UpdateFieldGeometryRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        try
        {
            var field = await _fieldService.UpdateGeometryAsync(projectId, fieldId, request);
            return field is null ? NotFound() : Ok(field);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPut("{fieldId}/properties")]
    public async Task<IActionResult> UpdateFieldProperties(string userId, string projectId, int fieldId, UpdateFieldPropertiesRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        try
        {
            var field = await _fieldService.UpdatePropertiesAsync(projectId, fieldId, request);
            return field is null ? NotFound() : Ok(field);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpDelete("{fieldId}")]
    public async Task<IActionResult> DeleteField(string userId, string projectId, int fieldId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var deleted = await _fieldService.DeleteAsync(projectId, fieldId);
        return deleted ? Ok() : NotFound();
    }

    [HttpGet("{fieldId}/work-logs")]
    public async Task<IActionResult> GetWorkLogs(string userId, string projectId, int fieldId,
        [FromQuery] bool includeSubFields = false, [FromQuery] int page = 1, [FromQuery] int pageSize = 20)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var logs = await _fieldWorkLogService.GetByFieldAsync(projectId, fieldId, includeSubFields, page, pageSize);
        return Ok(logs);
    }

    [HttpPost("{fieldId}/work-logs")]
    public async Task<IActionResult> CreateWorkLog(string userId, string projectId, int fieldId, FieldWorkLogRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        try
        {
            var log = await _fieldWorkLogService.CreateAsync(projectId, fieldId, request);
            return log is null ? NotFound() : Ok(log);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpDelete("{fieldId}/work-logs/{logId}")]
    public async Task<IActionResult> DeleteWorkLog(string userId, string projectId, int fieldId, int logId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var deleted = await _fieldWorkLogService.DeleteAsync(projectId, fieldId, logId);
        return deleted ? Ok() : NotFound();
    }
}
