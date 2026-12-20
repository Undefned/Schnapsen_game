using System.Text.Json.Nodes;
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

                return await WithGamesAsync(result, db, cancellationToken);
            })
            .WithName("RegisterUser")
            .WithSummary("Регистрация пользователя")
            .WithDescription("schnapsen.register_user(p_login, p_password). "
                             + "Возвращает access_token, refresh_token, сроки и список игр пользователя (games). "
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

                return await WithGamesAsync(result, db, cancellationToken);
            })
            .WithName("LoginUser")
            .WithSummary("Вход в аккаунт")
            .WithDescription("schnapsen.login_user(p_login, p_password). "
                             + "Возвращает access_token, refresh_token, сроки и список игр пользователя (games).")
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

        group.MapPost("/refresh", async (
                RefreshRequest body,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var result = await db.CallAsync(
                    "refresh_tokens",
                    cancellationToken,
                    SqlArgument.Text(body.RefreshToken));

                return result.ToHttpResult();
            })
            .WithName("RefreshTokens")
            .WithSummary("Обновление пары токенов по refresh_token")
            .WithDescription("schnapsen.refresh_tokens(p_refresh_token). Без Bearer-заголовка. "
                             + "По действующему refresh_token выдаёт новую пару access_token/refresh_token; "
                             + "старая пара перестаёт работать. Невалидный или истёкший refresh_token — 401.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        return app;
    }

    /// <summary>
    /// register_user/login_user возвращают только токены. Дополняем ответ списком игр:
    ///   games     — все игры пользователя (lobby: открытые, идущие, завершённые);
    ///   available — открытые игры (где ровно один игрок), куда можно присоединиться.
    /// Если играть не во что/негде — пустые массивы.
    /// При ошибке (result содержит error) ничего не дополняем и отдаём как есть.
    /// </summary>
    private static async Task<IResult> WithGamesAsync(
        JsonNode? authResult,
        SqlFunctionExecutor db,
        CancellationToken cancellationToken)
    {
        if (authResult is not JsonObject authObject || authObject.ContainsKey("error"))
        {
            return authResult.ToHttpResult();
        }

        var accessToken = authObject["access_token"]?.GetValue<string>();
        if (string.IsNullOrEmpty(accessToken))
        {
            return authResult.ToHttpResult();
        }

        var lobby = await db.CallAsync("get_lobby_state", cancellationToken, SqlArgument.Text(accessToken));
        var available = await db.CallAsync("get_available_games", cancellationToken, SqlArgument.Text(accessToken));

        authObject["games"] = GameStateMapper.MapLobbyState(lobby)?.Games is { } games
            ? System.Text.Json.JsonSerializer.SerializeToNode(games)
            : new JsonArray();

        authObject["available"] = GameStateMapper.MapAvailableGames(available) is { } openGames
            ? System.Text.Json.JsonSerializer.SerializeToNode(openGames)
            : new JsonArray();

        return authObject.ToHttpResult();
    }
}
