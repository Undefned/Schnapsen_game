namespace Schnapsen.Backend.Contracts;

public sealed record RegisterRequest(string? Login, string? Password);

public sealed record LoginRequest(string? Login, string? Password);

public sealed record RefreshRequest(string? RefreshToken);

public sealed record CreateGameRequest(int MoveTimeLimit, int PointsToWin);

public sealed record PlayCardRequest(int CardId);

public sealed record DeclareMarriageRequest(int KingCardId, int QueenCardId);

public sealed record SendInvitationRequest(
    string? ToLogin,
    int? MoveTimeLimit = null,
    int? PointsToWin = null);
