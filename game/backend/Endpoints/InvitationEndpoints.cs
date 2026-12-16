using Schnapsen.Backend.Contracts;
using Schnapsen.Backend.Infrastructure;

namespace Schnapsen.Backend.Endpoints;

public static class InvitationEndpoints
{
    public static IEndpointRouteBuilder MapInvitationEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/invitations").WithTags("Invitations");

        group.MapPost("", async (
                SendInvitationRequest body,
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync(
                    "send_invitation",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Text(body.ToLogin),
                    SqlArgument.NullableInt(body.MoveTimeLimit),
                    SqlArgument.NullableInt(body.PointsToWin));

                return result.ToMappedResult(GameStateMapper.MapSendInvitation);
            })
            .WithName("SendInvitation")
            .WithSummary("Пригласить игрока")
            .WithDescription("schnapsen.send_invitation(p_access_token, p_to_login, p_move_time_limit, p_points_to_win). "
                             + "status = pending | offline | matched. "
                             + "moveTimeLimit и pointsToWin необязательны: если не переданы — берутся параметры "
                             + "последней игры приглашающего, иначе 30 сек на ход и 2 победы. "
                             + "matched: у игрока уже было встречное приглашение — создаётся игра с параметрами "
                             + "первого приглашения, и вызывающий сразу в ней.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("/incoming", async (
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync(
                    "get_incoming_invitations",
                    cancellationToken,
                    SqlArgument.Text(token));

                return result.ToMappedResult(GameStateMapper.MapIncomingInvitations);
            })
            .WithName("GetIncomingInvitations")
            .WithSummary("Входящие приглашения")
            .WithDescription("schnapsen.get_incoming_invitations(p_access_token). "
                             + "Возвращает { invitations: [{ invitation_id, from_login, created_at }] }.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        group.MapGet("/online", async (
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync(
                    "get_online_players",
                    cancellationToken,
                    SqlArgument.Text(token));

                return result.ToMappedResult(GameStateMapper.MapOnlinePlayers);
            })
            .WithName("GetOnlinePlayers")
            .WithSummary("Игроки онлайн")
            .WithDescription("schnapsen.get_online_players(p_access_token). "
                             + "Игроки с действующим access_token, кроме вызывающего.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        group.MapPost("/{invitationId:int}/accept", async (
                int invitationId,
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync(
                    "accept_invitation",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(invitationId));

                return result.ToMappedResult(GameStateMapper.MapAcceptInvitation);
            })
            .WithName("AcceptInvitation")
            .WithSummary("Принять приглашение")
            .WithDescription("schnapsen.accept_invitation(p_access_token, p_invitation_id). "
                             + "Создаёт игру с параметрами приглашения (или последней игры приглашающего, иначе 30/2) "
                             + "и сразу садит второго игрока.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound);

        group.MapPost("/{invitationId:int}/decline", async (
                int invitationId,
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync(
                    "decline_invitation",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(invitationId));

                return result.ToMappedResult(GameStateMapper.MapDeclineInvitation);
            })
            .WithName("DeclineInvitation")
            .WithSummary("Отклонить приглашение")
            .WithDescription("schnapsen.decline_invitation(p_access_token, p_invitation_id).")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound);

        return app;
    }
}
