using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public interface IAuthService
{
    Task<bool> SignupAsync(SignupRequest request);
    Task<LoginResponse?> LoginAsync(LoginRequest request);
    Task<bool> UpdateProfileAsync(string userId, string? userName);
    Task<ChangePasswordResult> ChangePasswordAsync(string userId, string currentPassword, string newPassword);
    Task<DeleteAccountResult> DeleteAccountAsync(string userId, string password);
}
