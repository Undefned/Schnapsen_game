using System.Text.Json.Nodes;

namespace Schnapsen.Backend.Contracts;

/// <summary>
/// Ответы SQL-функций с полями в snake_case. Бекенд превращает их в явные DTO,
/// чтобы клиент получал стабильный контракт (все поля присутствуют,
/// отсутствующие — null) и не зависел от изменений JSONB в SQL.
/// </summary>
public sealed record CardDto(int CardId, string Rank, string Suit, int Points);

public sealed record PlayerDto(
    int PlayerId,
    string Login,
    int SeatNumber,
    int RoundScore,
    int CardsCount,
    int RoundsWon);

public sealed record TrickDto(int TrickId, bool IsMarriage, IReadOnlyList<CardDto> Cards);

public sealed record CompletedTrickDto(int TrickId, int? WinnerPlayerId, IReadOnlyList<CardDto> Cards);

/// <summary>
/// Ответ GET /api/games/{gameId} (schnapsen.get_game_state или
/// schnapsen.get_pre_round_state, если раунд ещё не начался).
/// </summary>
public sealed record GameStateDto
{
    public required int GameId { get; init; }

    /// <summary>waiting_for_opponent | in_progress | round_finished | game_finished.</summary>
    public required string Status { get; init; }

    public int? RoundId { get; init; }

    public int? RoundNumber { get; init; }

    public string? TrumpSuit { get; init; }

    public int MoveTimeLimit { get; init; }

    public DateTime? MoveStartedAt { get; init; }

    public int? RemainingSeconds { get; init; }

    public int PointsToWin { get; init; }

    public int MyPlayerId { get; init; }

    public int? CurrentPlayerId { get; init; }

    public IReadOnlyList<CardDto> MyCards { get; init; } = [];

    public int MyScore { get; init; }

    public IReadOnlyList<PlayerDto> Players { get; init; } = [];

    public TrickDto? CurrentTrick { get; init; }

    public CompletedTrickDto? LastCompletedTrick { get; init; }

    /// <summary>Победитель раунда; для game_finished — победитель матча.</summary>
    public int? RoundWinnerPlayerId { get; init; }

    public int? GamePoints { get; init; }

    /// <summary>ready — можно начинать следующий раунд; null — раунд идёт или матч окончен.</summary>
    public string? NextRound { get; init; }

    /// <summary>tie | move_timeout | ... — причина завершения раунда.</summary>
    public string? EndReason { get; init; }

    /// <summary>
    /// Итог только что завершившегося раунда (показывается 5 секунд модальным окном).
    /// Заполнен, когда раунд завершён, но игра продолжается и следующий раунд уже стартовал
    /// автоматически. Для game_finished — null (итог в winner_player_id/game_points).
    /// </summary>
    public LastRoundDto? LastRound { get; init; }

    public int? TimedOutPlayerId { get; init; }

    public int? WinnerPlayerId { get; init; }

    public bool IsMyTurn => Status == "in_progress" && CurrentPlayerId == MyPlayerId;
}

/// <summary>Итог завершившегося раунда (поле last_round в ответе get_game_state).</summary>
public sealed record LastRoundDto(
    int RoundId,
    int RoundNumber,
    string Status,
    int? WinnerPlayerId,
    int? GamePoints,
    string? EndReason,
    IReadOnlyList<LastRoundPlayerScoreDto> Scores);

public sealed record LastRoundPlayerScoreDto(
    int PlayerId,
    string Login,
    int SeatNumber,
    int RoundScore);

public sealed record AvailableGameDto(
    int GameId,
    int MoveTimeLimit,
    int PointsToWin,
    int PlayersCount,
    IReadOnlyList<PlayerDto> Players);

public sealed record LobbyGameDto(
    int GameId,
    string Status,
    int PlayersCount,
    IReadOnlyList<PlayerDto> Players,
    int PointsToWin,
    int MoveTimeLimit,
    int? RoundNumber,
    string? RoundStatus,
    int? RoundWinnerPlayerId,
    int? GamePoints,
    int MyPlayerId,
    int MyRoundsWon);

public sealed record LobbyStateDto(IReadOnlyList<LobbyGameDto> Games);

public sealed record IncomingInvitationDto(int InvitationId, string FromLogin, DateTime CreatedAt);

public sealed record IncomingInvitationsDto(IReadOnlyList<IncomingInvitationDto> Invitations);

public sealed record OnlinePlayerDto(string Login);

public sealed record OnlinePlayersDto(IReadOnlyList<OnlinePlayerDto> Players);

public sealed record SendInvitationResultDto(
    string Status,
    int? InvitationId,
    string? ToLogin,
    int? GameId,
    int? PointsToWin,
    int? MoveTimeLimit);

public sealed record AcceptInvitationResultDto(
    string Status,
    int GameId,
    int MoveTimeLimit,
    int PointsToWin);

public sealed record DeclineInvitationResultDto(string Status, int InvitationId);

/// <summary>
/// Разбор JSONB SQL-функций в DTO. Возвращает null, если ответ нельзя
/// разобрать как ожидаемую структуру (тогда отдаётся исходный JSON).
/// </summary>
public static class GameStateMapper
{
    public static GameStateDto? MapGameState(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new GameStateDto
        {
            GameId = obj.Int("game_id") ?? 0,
            Status = obj.String("game_status") ?? obj.String("status") ?? "unknown",
            RoundId = obj.Int("round_id"),
            RoundNumber = obj.Int("round_number"),
            TrumpSuit = obj.String("trump_suit"),
            MoveTimeLimit = obj.Int("move_time_limit") ?? 0,
            MoveStartedAt = obj.DateTime("move_started_at"),
            RemainingSeconds = obj.Int("remaining_seconds"),
            PointsToWin = obj.Int("points_to_win") ?? 0,
            MyPlayerId = obj.Int("my_player_id") ?? 0,
            CurrentPlayerId = obj.Int("current_player_id"),
            MyCards = obj.Array("my_cards").Select(Card).ToList(),
            MyScore = obj.Int("my_score") ?? 0,
            Players = obj.Array("players").Select(Player).ToList(),
            CurrentTrick = obj.Object("current_trick") is { } trick
                ? new TrickDto(
                    trick.Int("trick_id") ?? 0,
                    trick.Bool("is_marriage") ?? false,
                    trick.Array("cards").Select(Card).ToList())
                : null,
            LastCompletedTrick = obj.Object("last_completed_trick") is { } completed
                ? new CompletedTrickDto(
                    completed.Int("trick_id") ?? 0,
                    completed.Int("winner_player_id"),
                    completed.Array("cards").Select(Card).ToList())
                : null,
            RoundWinnerPlayerId = obj.Int("round_winner_player_id"),
            GamePoints = obj.Int("game_points"),
            NextRound = obj.String("next_round"),
            EndReason = obj.String("end_reason"),
            LastRound = obj.Object("last_round") is { } lastRound
                ? new LastRoundDto(
                    lastRound.Int("round_id") ?? 0,
                    lastRound.Int("round_number") ?? 0,
                    lastRound.String("status") ?? "round_finished",
                    lastRound.Int("winner_player_id"),
                    lastRound.Int("game_points"),
                    lastRound.String("end_reason"),
                    lastRound.Array("scores").OfType<JsonObject>().Select(score => new LastRoundPlayerScoreDto(
                        score.Int("player_id") ?? 0,
                        score.String("login") ?? string.Empty,
                        score.Int("seat_number") ?? 0,
                        score.Int("round_score") ?? 0)).ToList())
                : null,
            TimedOutPlayerId = obj.Int("timed_out_player_id"),
            WinnerPlayerId = obj.Int("winner_player_id")
        };
    }

    public static AvailableGameDto? MapAvailableGame(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error") || obj.Int("game_id") is null)
        {
            return null;
        }

        return new AvailableGameDto(
            obj.Int("game_id")!.Value,
            obj.Int("move_time_limit") ?? 0,
            obj.Int("points_to_win") ?? 0,
            obj.Int("players_count") ?? 0,
            obj.Array("players").Select(Player).ToList());
    }

    /// <summary>
    /// get_available_games в SQL возвращает объект при одной игре и массив
    /// при нескольких (агрегат без GROUP BY). Клиент всегда получает массив.
    /// </summary>
    public static List<AvailableGameDto>? MapAvailableGames(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj when obj.ContainsKey("error"):
                return null;
            case JsonObject obj:
                return MapAvailableGame(obj) is { } single ? [single] : null;
            case JsonArray array:
                return array
                    .OfType<JsonObject>()
                    .Where(item => !item.ContainsKey("error"))
                    .Select(MapAvailableGame)
                    .Where(item => item is not null)
                    .Select(item => item!)
                    .ToList();
            default:
                return null;
        }
    }

    public static LobbyStateDto? MapLobbyState(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new LobbyStateDto(obj.Array("games").OfType<JsonObject>().Select(game => new LobbyGameDto(
            game.Int("game_id") ?? 0,
            game.String("status") ?? "unknown",
            game.Int("players_count") ?? 0,
            game.Array("players").Select(Player).ToList(),
            game.Int("points_to_win") ?? 0,
            game.Int("move_time_limit") ?? 0,
            game.Int("round_number"),
            game.String("round_status"),
            game.Int("round_winner_player_id"),
            game.Int("game_points"),
            game.Int("my_player_id") ?? 0,
            game.Int("my_rounds_won") ?? 0)).ToList());
    }

    public static IncomingInvitationsDto? MapIncomingInvitations(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new IncomingInvitationsDto(
            obj.Array("invitations").OfType<JsonObject>().Select(invitation => new IncomingInvitationDto(
                invitation.Int("invitation_id") ?? 0,
                invitation.String("from_login") ?? string.Empty,
                invitation.DateTime("created_at") ?? DateTime.MinValue)).ToList());
    }

    public static OnlinePlayersDto? MapOnlinePlayers(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new OnlinePlayersDto(
            obj.Array("players")
                .OfType<JsonObject>()
                .Select(player => new OnlinePlayerDto(player.String("login") ?? string.Empty))
                .ToList());
    }

    public static SendInvitationResultDto? MapSendInvitation(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new SendInvitationResultDto(
            obj.String("status") ?? "unknown",
            obj.Int("invitation_id"),
            obj.String("to_login"),
            obj.Int("game_id"),
            obj.Int("points_to_win"),
            obj.Int("move_time_limit"));
    }

    public static AcceptInvitationResultDto? MapAcceptInvitation(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new AcceptInvitationResultDto(
            obj.String("status") ?? "accepted",
            obj.Int("game_id") ?? 0,
            obj.Int("move_time_limit") ?? 0,
            obj.Int("points_to_win") ?? 0);
    }

    public static DeclineInvitationResultDto? MapDeclineInvitation(JsonNode? node)
    {
        if (node is not JsonObject obj || obj.ContainsKey("error"))
        {
            return null;
        }

        return new DeclineInvitationResultDto(
            obj.String("status") ?? "declined",
            obj.Int("invitation_id") ?? 0);
    }

    private static CardDto Card(JsonNode? node)
    {
        var obj = node as JsonObject;
        return new CardDto(
            obj?.Int("card_id") ?? 0,
            obj?.String("rank") ?? string.Empty,
            obj?.String("suit") ?? string.Empty,
            obj?.Int("points") ?? 0);
    }

    private static PlayerDto Player(JsonNode? node)
    {
        var obj = node as JsonObject;
        return new PlayerDto(
            obj?.Int("player_id") ?? 0,
            obj?.String("login") ?? string.Empty,
            obj?.Int("seat_number") ?? 0,
            obj?.Int("round_score") ?? 0,
            obj?.Int("cards_count") ?? 0,
            obj?.Int("rounds_won") ?? 0);
    }
}

/// <summary>Безопасное чтение полей JSONB: отсутствующее поле и null — null.</summary>
public static class JsonNodeReadExtensions
{
    public static JsonObject? Object(this JsonObject obj, string name) => obj[name] as JsonObject;

    public static IReadOnlyList<JsonNode> Array(this JsonObject obj, string name) =>
        obj[name] is JsonArray array
            ? array.Where(item => item is not null).Select(item => item!).ToList()
            : [];

    public static int? Int(this JsonObject obj, string name) =>
        obj[name] is JsonValue value && value.TryGetValue<int>(out var result) ? result : null;

    public static bool? Bool(this JsonObject obj, string name) =>
        obj[name] is JsonValue value && value.TryGetValue<bool>(out var result) ? result : null;

    public static string? String(this JsonObject obj, string name) =>
        obj[name] is JsonValue value && value.TryGetValue<string>(out var result) ? result : null;

    public static DateTime? DateTime(this JsonObject obj, string name) =>
        obj[name] is JsonValue value
        && value.TryGetValue<string>(out var text)
        && System.DateTime.TryParse(text, null, System.Globalization.DateTimeStyles.RoundtripKind, out var result)
            ? result
            : null;
}
