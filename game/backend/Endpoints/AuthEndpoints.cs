using Schnapsen.Backend.Contracts;
using Schnapsen.Backend.Infrastructure;

namespace Schnapsen.Backend.Endpoints;

public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth").WithTags("Auth");

        group.MapPost("/register", async (
                RegisterRequest body,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var result = await db.CallAsync(
                    "register_user",
                    cancellationToken,
                    SqlArgument.Text(body.Login),
                    SqlArgument.Text(body.Password));

                return result.ToHttpResult();
            })
            .WithName("RegisterUser")
            .WithSummary("Регистрация пользователя")
            .WithDescription("schnapsen.register_user(p_login, p_password). "
                             + "Возвращает access_token, refresh_token и данные пользователя. "
                             + "Токены нигде не надо передавать в заголовке.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/login", async (
                LoginRequest body,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var result = await db.CallAsync(
                    "login_user",
                    cancellationToken,
                    SqlArgument.Text(body.Login),
                    SqlArgument.Text(body.Password));

                return result.ToHttpResult();
            })
            .WithName("LoginUser")
            .WithSummary("Вход в аккаунт")
            .WithDescription("schnapsen.login_user(p_login, p_password). "
                             + "Возвращает access_token и refresh_token.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status403Forbidden);

        group.MapPost("/logout", async (
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync("logout_user", cancellationToken, SqlArgument.Text(token));
                return result.ToHttpResult();
            })
            .WithName("LogoutUser")
            .WithSummary("Выход на текущем устройстве")
            .WithDescription("schnapsen.logout_user(p_access_token). Удаляет переданный access_token.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        group.MapPost("/logout-all", async (
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync("logout_all_devices", cancellationToken, SqlArgument.Text(token));
                return result.ToHttpResult();
            })
            .WithName("LogoutAllDevices")
            .WithSummary("Выход на всех устройствах")
            .WithDescription("schnapsen.logout_all_devices(p_access_token). Удаляет все токены пользователя.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        return app;
    }
}
