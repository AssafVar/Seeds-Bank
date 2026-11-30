using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public enum ChangePasswordOutcome { Changed, UserNotFound, WrongPassword, SameAsCurrent, Throttled }

// Session is the fresh login (new token for the rotated security stamp) when the outcome is Changed.
public record ChangePasswordResult(ChangePasswordOutcome Outcome, LoginResponse? Session = null, TimeSpan? RetryAfter = null);

public enum DeleteAccountOutcome { Deleted, UserNotFound, WrongPassword, OwnsProjects, LastAdmin, Throttled }

public record DeleteAccountResult(DeleteAccountOutcome Outcome, int ProjectCount = 0, TimeSpan? RetryAfter = null);
