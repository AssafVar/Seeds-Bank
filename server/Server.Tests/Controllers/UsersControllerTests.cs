using System.Reflection;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Controllers;

public class UsersControllerTests
{
    private static SignupRequest MakeSignupRequest() => new() { Email = "casey@example.com", Password = "hunter22" };

    [Fact]
    public async Task Signup_returns_ok_when_the_account_is_created()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.SignupAsync(It.IsAny<SignupRequest>())).ReturnsAsync(true);
        var controller = new UsersController(service.Object);

        var result = await controller.Signup(MakeSignupRequest());

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task Signup_returns_conflict_when_the_email_is_already_registered()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.SignupAsync(It.IsAny<SignupRequest>())).ReturnsAsync(false);
        var controller = new UsersController(service.Object);

        var result = await controller.Signup(MakeSignupRequest());

        Assert.IsType<ConflictObjectResult>(result);
    }

    [Fact]
    public async Task Login_returns_ok_with_a_token_for_correct_credentials()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.LoginAsync(It.IsAny<LoginRequest>())).ReturnsAsync(new LoginResponse { UserId = "u1", Email = "casey@example.com", Token = "jwt" });
        var controller = new UsersController(service.Object);

        var result = await controller.Login(new LoginRequest { Email = "casey@example.com", Password = "hunter22" });

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task Login_returns_unauthorized_for_incorrect_credentials()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.LoginAsync(It.IsAny<LoginRequest>())).ReturnsAsync((LoginResponse?)null);
        var controller = new UsersController(service.Object);

        var result = await controller.Login(new LoginRequest { Email = "casey@example.com", Password = "wrong" });

        var unauthorized = Assert.IsType<UnauthorizedObjectResult>(result);
        Assert.Equal("Wrong email or password. Please try again.", unauthorized.Value);
    }

    [Fact]
    public async Task UpdateProfile_returns_ok_for_the_caller_s_own_authenticated_userId()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.UpdateProfileAsync("u1", "New Name")).ReturnsAsync(true);
        var controller = new UsersController(service.Object);
        ControllerTestHelpers.SetUser(controller, "u1");

        var result = await controller.UpdateProfile(new UpdateProfileRequest { UserName = "New Name" });

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task UpdateProfile_returns_not_found_when_the_user_no_longer_exists()
    {
        var service = new Mock<IAuthService>();
        service.Setup(s => s.UpdateProfileAsync("u1", "New Name")).ReturnsAsync(false);
        var controller = new UsersController(service.Object);
        ControllerTestHelpers.SetUser(controller, "u1");

        var result = await controller.UpdateProfile(new UpdateProfileRequest { UserName = "New Name" });

        Assert.IsType<NotFoundResult>(result);
    }

    [Fact]
    public async Task UpdateProfile_returns_unauthorized_when_the_request_has_no_userId_claim()
    {
        var service = new Mock<IAuthService>();
        var controller = new UsersController(service.Object);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext(),
        };

        var result = await controller.UpdateProfile(new UpdateProfileRequest { UserName = "New Name" });

        Assert.IsType<UnauthorizedResult>(result);
    }

    // ---- change password ----

    private static (UsersController controller, Mock<IAuthService> service) Signed(string userId = "u1")
    {
        var service = new Mock<IAuthService>();
        var controller = new UsersController(service.Object);
        ControllerTestHelpers.SetUser(controller, userId);
        return (controller, service);
    }

    private static T Body<T>(IActionResult result) where T : class =>
        (T)((ObjectResult)result).Value!;

    private static string Prop(object body, string name) =>
        body.GetType().GetProperty(name)!.GetValue(body)!.ToString()!;

    [Fact]
    public async Task ChangePassword_returns_the_fresh_session_on_success()
    {
        var (controller, service) = Signed();
        var session = new LoginResponse { UserId = "u1", Email = "casey@example.com", Token = "new-jwt" };
        service.Setup(s => s.ChangePasswordAsync("u1", "old-pass", "new-pass-1"))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.Changed, session));

        var result = await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "old-pass", NewPassword = "new-pass-1" });

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Same(session, ok.Value);
    }

    [Fact]
    public async Task ChangePassword_wrong_current_password_is_400_with_a_message_never_401()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.ChangePasswordAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.WrongPassword));

        var result = await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "new-pass-1" });

        var bad = Assert.IsType<BadRequestObjectResult>(result);
        Assert.Equal(400, bad.StatusCode);
        Assert.Equal("Your current password is incorrect.", Prop(bad.Value!, "message"));
    }

    [Fact]
    public async Task ChangePassword_same_password_is_400_with_a_message()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.ChangePasswordAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.SameAsCurrent));

        var result = await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "x" });

        var bad = Assert.IsType<BadRequestObjectResult>(result);
        Assert.Equal("Choose a password you are not using now.", Prop(bad.Value!, "message"));
    }

    [Fact]
    public async Task ChangePassword_missing_user_is_404()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.ChangePasswordAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.UserNotFound));

        Assert.IsType<NotFoundResult>(await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "new-pass-1" }));
    }

    [Fact]
    public async Task ChangePassword_throttled_is_429_with_retry_after()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.ChangePasswordAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.Throttled, RetryAfter: TimeSpan.FromSeconds(42)));

        var result = await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "new-pass-1" });

        Assert.Equal(429, ((ObjectResult)result).StatusCode);
        Assert.Equal("42", controller.Response.Headers.RetryAfter.ToString());
    }

    [Fact]
    public async Task ChangePassword_without_a_userId_claim_is_401_and_calls_nothing()
    {
        var service = new Mock<IAuthService>();
        var controller = new UsersController(service.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() },
        };

        var result = await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "new-pass-1" });

        Assert.IsType<UnauthorizedResult>(result);
        service.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task ChangePassword_uses_only_the_claim_userId()
    {
        var (controller, service) = Signed("claim-user");
        service.Setup(s => s.ChangePasswordAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new ChangePasswordResult(ChangePasswordOutcome.WrongPassword));

        await controller.ChangePassword(new ChangePasswordRequest { CurrentPassword = "x", NewPassword = "new-pass-1" });

        service.Verify(s => s.ChangePasswordAsync("claim-user", "x", "new-pass-1"), Times.Once);
    }

    // ---- delete account ----

    [Fact]
    public async Task DeleteAccount_returns_204_when_deleted()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync("u1", "pw")).ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.Deleted));

        Assert.IsType<NoContentResult>(await controller.DeleteAccount(new DeleteAccountRequest { Password = "pw" }));
    }

    [Fact]
    public async Task DeleteAccount_wrong_password_is_400_never_401_or_403()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync(It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.WrongPassword));

        var result = await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" });

        var bad = Assert.IsType<BadRequestObjectResult>(result);
        Assert.Equal(400, bad.StatusCode);
        Assert.Equal("Your password is incorrect.", Prop(bad.Value!, "message"));
    }

    [Theory]
    [InlineData(1, "You own 1 project. Delete it first, or ask an admin.")]
    [InlineData(3, "You own 3 projects. Delete them first, or ask an admin.")]
    public async Task DeleteAccount_owning_projects_is_409_with_code_count_and_message(int count, string message)
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync(It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.OwnsProjects, count));

        var result = await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" });

        var conflict = Assert.IsType<ConflictObjectResult>(result);
        Assert.Equal(message, Prop(conflict.Value!, "message"));
        Assert.Equal("owns-projects", Prop(conflict.Value!, "code"));
        Assert.Equal(count.ToString(), Prop(conflict.Value!, "projectCount"));
    }

    [Fact]
    public async Task DeleteAccount_last_admin_is_409_with_code()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync(It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.LastAdmin));

        var result = await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" });

        var conflict = Assert.IsType<ConflictObjectResult>(result);
        Assert.Equal("You are the only admin. Make another admin first.", Prop(conflict.Value!, "message"));
        Assert.Equal("last-admin", Prop(conflict.Value!, "code"));
    }

    [Fact]
    public async Task DeleteAccount_missing_user_is_404()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync(It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.UserNotFound));

        Assert.IsType<NotFoundResult>(await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" }));
    }

    [Fact]
    public async Task DeleteAccount_throttled_is_429_with_retry_after()
    {
        var (controller, service) = Signed();
        service.Setup(s => s.DeleteAccountAsync(It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(new DeleteAccountResult(DeleteAccountOutcome.Throttled, RetryAfter: TimeSpan.FromSeconds(30)));

        var result = await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" });

        Assert.Equal(429, ((ObjectResult)result).StatusCode);
        Assert.Equal("30", controller.Response.Headers.RetryAfter.ToString());
    }

    [Fact]
    public async Task DeleteAccount_without_a_userId_claim_is_401_and_calls_nothing()
    {
        var service = new Mock<IAuthService>();
        var controller = new UsersController(service.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() },
        };

        Assert.IsType<UnauthorizedResult>(await controller.DeleteAccount(new DeleteAccountRequest { Password = "x" }));
        service.VerifyNoOtherCalls();
    }

    // ---- shape of the two new actions ----

    public static IEnumerable<object[]> AccountActions() => new[]
    {
        new object[] { nameof(UsersController.ChangePassword) },
        new object[] { nameof(UsersController.DeleteAccount) },
    };

    [Theory]
    [MemberData(nameof(AccountActions))]
    public void Account_actions_are_authorized_rate_limited_and_take_no_user_id(string action)
    {
        var method = typeof(UsersController).GetMethod(action)!;

        Assert.NotNull(method.GetCustomAttribute<AuthorizeAttribute>());
        Assert.Null(method.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Equal(HostingExtensions.LoginPolicy, method.GetCustomAttribute<EnableRateLimitingAttribute>()!.PolicyName);
        Assert.Contains(method.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(AccountRateLimitFilter));

        // The only input is the body DTO: no route or query user id.
        var parameter = Assert.Single(method.GetParameters());
        Assert.EndsWith("Request", parameter.ParameterType.Name);
        var template = method.GetCustomAttributes().OfType<Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute>().Single().Template!;
        Assert.DoesNotContain("{", template);
    }

    [Fact]
    public void Account_routes_are_post_password_and_delete_me()
    {
        var post = typeof(UsersController).GetMethod(nameof(UsersController.ChangePassword))!.GetCustomAttribute<HttpPostAttribute>()!;
        var delete = typeof(UsersController).GetMethod(nameof(UsersController.DeleteAccount))!.GetCustomAttribute<HttpDeleteAttribute>()!;

        Assert.Equal("password", post.Template);
        Assert.Equal("me", delete.Template);
        Assert.Equal("api/users", typeof(UsersController).GetCustomAttribute<RouteAttribute>()!.Template);
    }

    [Fact]
    public void Request_bodies_carry_no_user_identity()
    {
        Assert.Equal(new[] { "CurrentPassword", "NewPassword" }, typeof(ChangePasswordRequest).GetProperties().Select(p => p.Name).Order());
        Assert.Equal(new[] { "Password" }, typeof(DeleteAccountRequest).GetProperties().Select(p => p.Name));
        Assert.DoesNotContain(typeof(SignupRequest).GetProperties(), p => p.Name == "UserId");
    }

    [Theory]
    [MemberData(nameof(AccountActions))]
    public async Task Account_actions_without_a_token_are_refused_and_with_one_are_allowed(string action)
    {
        // The pipeline answers 401 when the endpoint's policy fails for an anonymous caller.
        var services = new ServiceCollection().AddLogging().AddAuthorization().BuildServiceProvider();
        var provider = services.GetRequiredService<IAuthorizationPolicyProvider>();
        var authorization = services.GetRequiredService<IAuthorizationService>();
        var data = typeof(UsersController).GetMethod(action)!.GetCustomAttributes<AuthorizeAttribute>(true).Cast<IAuthorizeData>().ToList();
        var policy = await AuthorizationPolicy.CombineAsync(provider, data);

        var anonymous = await authorization.AuthorizeAsync(new ClaimsPrincipal(new ClaimsIdentity()), null, policy!);
        var signedIn = await authorization.AuthorizeAsync(
            new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("userId", "u1") }, "Bearer")), null, policy!);

        Assert.False(anonymous.Succeeded);
        Assert.True(signedIn.Succeeded);
    }
}
