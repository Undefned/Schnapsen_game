using Schnapsen.Backend.Contracts;
using Schnapsen.Backend.Infrastructure;

namespace Schnapsen.Backend.Endpoints;

public static class GameEndpoints
{
    public static IEndpointRouteBuilder MapGameEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/games").WithTags("Games");

        // Добавленные эндпоинты объявлены раньше /{gameId:int},
        // чтобы «lobby» не пытались разобрать как int.
        group.MapGet("/lobby", async (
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
                    "get_lobby_state",
                    cancellationToken,
                    SqlArgument.Text(token));
                return result.ToMappedResult(GameStateMapper.MapLobbyState);
            })
            .WithName("GetLobbyState")
            .WithSummary("Сводка по играм пользователя")
            .WithDescription("schnapsen.get_lobby_state(p_access_token). "
                             + "Возвращает { games: [{ game_id, status, players, ... }] }: "
                             + "открытые комнаты, идущие и недавно завершённые игры.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        // GET /api/games/{gameId}/raw отключён: для игры он не нужен, состояние отдаёт GET /api/games/{gameId}.
        // group.MapGet("/{gameId:int}/raw", async (
        //         int gameId,
        //         HttpRequest request,
        //         SqlFunctionExecutor db,
        //         CancellationToken cancellationToken) =>
        //     {
        //         var token = request.GetAccessToken();
        //         if (token is null)
        //         {
        //             return ApiResults.MissingAccessToken();
        //         }
        //
        //         var result = await db.CallAsync(
        //             "get_game_state",
        //             cancellationToken,
        //             SqlArgument.Text(token),
        //             SqlArgument.Int(gameId));
        //
        //         return result.ToHttpResult();
        //     })
        //     .WithName("GetRawGameState")
        //     .WithSummary("Сырое состояние игры (без нормализации)")
        //     .WithDescription("То же, что GET /api/games/{gameId}, но без нормализации undefined/null "
        //                      + "и с исходными именами полей (my_cards, card_id, ...). "
        //                      + "Полезно для отладки и инструментов тестирования.")
        //     .Produces(StatusCodes.Status200OK)
        //     .Produces(StatusCodes.Status401Unauthorized)
        //     .Produces(StatusCodes.Status404NotFound);

        group.MapPost("", async (
                CreateGameRequest body,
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
                    "create_game",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(body.MoveTimeLimit),
                    SqlArgument.Int(body.PointsToWin));

                return result.ToHttpResult();
            })
            .WithName("CreateGame")
            .WithSummary("Создать игру")
            .WithDescription("schnapsen.create_game(p_access_token, p_move_time_limit, p_points_to_win). "
                             + "Создатель автоматически садится за первый стол.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized);

        group.MapGet("/available", async (
                HttpRequest request,
                SqlFunctionExecutor db,
                CancellationToken cancellationToken) =>
            {
                var token = request.GetAccessToken();
                if (token is null)
                {
                    return ApiResults.MissingAccessToken();
                }

                var result = await db.CallAsync("get_available_games", cancellationToken, SqlArgument.Text(token));
                return result.ToMappedResult(GameStateMapper.MapAvailableGames);
            })
            .WithName("GetAvailableGames")
            .WithSummary("Список открытых игр")
            .WithDescription("schnapsen.get_available_games(p_access_token). "
                             + "Возвращает массив игр, в которых сейчас ровно один игрок "
                             + "(SQL-функция при одной игре отдаёт объект — бекенд всегда отдаёт массив).")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        group.MapGet("/{gameId:int}", async (
                int gameId,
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
                    "get_game_state",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToMappedResult(GameStateMapper.MapGameState);
            })
            .WithName("GetGameState")
            .WithSummary("Состояние игры")
            .WithDescription("schnapsen.get_game_state(p_access_token, p_game_id). "
                             + "Возвращает руки, текущую взятку, очки, таймер, статус. "
                             + "Внутри сам разрешает просрочку хода. "
                             + "Пока раунд не начат — состояние комнаты ожидания. "
                             + "Сырой JSON: GET /api/games/{gameId}/raw.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound);

        group.MapPost("/{gameId:int}/join", async (
                int gameId,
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
                    "join_game",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToHttpResult();
            })
            .WithName("JoinGame")
            .WithSummary("Присоединиться к игре")
            .WithDescription("schnapsen.join_game(p_access_token, p_game_id). "
                             + "Второй игрок автоматически запускает первый раунд.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/{gameId:int}/leave", async (
                int gameId,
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
                    "leave_game",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToHttpResult();
            })
            .WithName("LeaveGame")
            .WithSummary("Покинуть игру")
            .WithDescription("schnapsen.leave_game(p_access_token, p_game_id). "
                             + "Для второго игрока считается техническим поражением в раунде.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound);

        group.MapDelete("/{gameId:int}", async (
                int gameId,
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
                    "cancel_game",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToHttpResult();
            })
            .WithName("CancelGame")
            .WithSummary("Закрыть открытую комнату")
            .WithDescription("schnapsen.cancel_game(p_access_token, p_game_id). "
                             + "Удаляет игрока из комнаты, где он остался один "
                             + "(кнопка «Выйти из игры» на экране ожидания). "
                             + "Если игра уже началась — 409, используйте POST /leave.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/{gameId:int}/next-round", async (
                int gameId,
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
                    "start_next_round",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToHttpResult();
            })
            .WithName("StartNextRound")            .WithSummary("Начать следующий раунд")
            .WithDescription("schnapsen.start_next_round(p_access_token, p_game_id). "
                             + "Если текущий раунд ещё идёт — вернёт его состояние, если игра окончена — результат игры.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status403Forbidden)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/play-card", async (
                PlayCardRequest body,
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
                    "play_card",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(body.CardId));

                return result.ToHttpResult();
            })
            .WithName("PlayCard")
            .WithSummary("Сыграть карту")
            .WithDescription("schnapsen.play_card(p_access_token, p_card_id). "
                             + "Игра определяет её по card_id, отдельный game_id не нужен.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/declare-marriage", async (
                DeclareMarriageRequest body,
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
                    "declare_marriage",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(body.KingCardId),
                    SqlArgument.Int(body.QueenCardId));

                return result.ToHttpResult();
            })
            .WithName("DeclareMarriage")
            .WithSummary("Объявить марььяж")
            .WithDescription("schnapsen.declare_marriage(p_access_token, p_king_card_id, p_queen_card_id). "
                             + "Игра определяется по картам, отдельный game_id не нужен.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        group.MapPost("/{gameId:int}/declare-schnapsen", async (
                int gameId,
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
                    "declare_schnapsen",
                    cancellationToken,
                    SqlArgument.Text(token),
                    SqlArgument.Int(gameId));

                return result.ToHttpResult();
            })
            .WithName("DeclareSchnapsen")
            .WithSummary("Объявить шнапс")
            .WithDescription("schnapsen.declare_schnapsen(p_access_token, p_game_id). "
                             + "Закрывает раунд: при >= 66 очков победа, иначе победа соперника.")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status409Conflict);

        return app;
    }
}
