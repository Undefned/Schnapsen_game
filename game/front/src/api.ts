/**
 * HTTP-клиент бекенда Schnapsen 66 (backend/).
 * В dev-режиме запросы идут на /api и проксируются Vite на бекенд
 * (см. vite.config.ts); адрес можно переопределить через VITE_API_URL.
 * В продакшене без прокси задайте VITE_API_URL=http://host:port.
 */

const BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export type Card = {
  cardId: number;
  rank: string;
  suit: string;
  points: number;
};

export type Player = {
  playerId: number;
  login: string;
  seatNumber: number;
  roundScore: number;
  cardsCount: number;
  roundsWon: number;
};

export type Trick = {
  trickId: number;
  isMarriage: boolean;
  cards: Card[];
};

export type CompletedTrick = {
  trickId: number;
  winnerPlayerId: number | null;
  cards: Card[];
};

export type GameStatus =
  | "waiting_for_opponent"
  | "in_progress"
  | "round_finished"
  | "game_finished";

export type LastRoundScore = {
  playerId: number;
  login: string;
  seatNumber: number;
  roundScore: number;
};

export type LastRound = {
  roundId: number;
  roundNumber: number;
  status: string;
  winnerPlayerId: number | null;
  gamePoints: number | null;
  endReason: string | null;
  scores: LastRoundScore[];
};

export type ActionResponse = {
  status?: string;
  winner_player_id?: number | null;
  game_points?: number | null;
  reason?: string | null;
  round_score_1?: number | null;
  round_score_2?: number | null;
  timed_out_player_id?: number | null;
  [key: string]: unknown;
};

export type GameState = {
  gameId: number;
  status: GameStatus;
  roundId: number | null;
  roundNumber: number | null;
  trumpSuit: string | null;
  moveTimeLimit: number;
  moveStartedAt: string | null;
  remainingSeconds: number | null;
  pointsToWin: number;
  myPlayerId: number;
  currentPlayerId: number | null;
  myCards: Card[];
  myScore: number;
  players: Player[];
  currentTrick: Trick | null;
  lastCompletedTrick: CompletedTrick | null;
  roundWinnerPlayerId: number | null;
  gamePoints: number | null;
  nextRound: string | null;
  lastRound: LastRound | null;
  endReason: string | null;
  timedOutPlayerId: number | null;
  winnerPlayerId: number | null;
  isMyTurn: boolean;
};

export type AvailableGame = {
  gameId: number;
  moveTimeLimit: number;
  pointsToWin: number;
  playersCount: number;
  players: Player[];
};

export type LobbyGame = {
  gameId: number;
  status: GameStatus;
  playersCount: number;
  players: Player[];
  pointsToWin: number;
  moveTimeLimit: number;
  roundNumber: number | null;
  roundStatus: string | null;
  roundWinnerPlayerId: number | null;
  gamePoints: number | null;
  myPlayerId: number;
  myRoundsWon: number;
};

export type IncomingInvitation = {
  invitationId: number;
  fromLogin: string;
  createdAt: string;
};

export type OnlinePlayer = { login: string };

export type SendInvitationResult = {
  status: "pending" | "offline" | "matched";
  invitationId: number | null;
  toLogin: string | null;
  gameId: number | null;
  pointsToWin: number | null;
  moveTimeLimit: number | null;
};

export type AcceptInvitationResult = {
  status: string;
  gameId: number;
  moveTimeLimit: number;
  pointsToWin: number;
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let accessToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Вызывается при 401: сессия истекла, нужен повторный вход. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "Бекенд недоступен. Запустите его и обновите страницу.");
  }

  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const message =
      data && typeof data === "object" && "message" in data
        ? String((data as { message: unknown }).message)
        : `Ошибка сервера (${response.status})`;
    if (response.status === 401) unauthorizedHandler?.();
    throw new ApiError(response.status, message);
  }

  return data as T;
}

type AuthResponse = {
  access_token: string;
  refresh_token: string;
};

export const api = {
  register: (login: string, password: string) =>
    request<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: { login, password },
    }),

  login: (login: string, password: string) =>
    request<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: { login, password },
    }),

  logout: () => request<unknown>("/api/auth/logout", { method: "POST" }),

  logoutAll: () => request<unknown>("/api/auth/logout-all", { method: "POST" }),

  createGame: (moveTimeLimit: number, pointsToWin: number) =>
    request<{ game_id: number; player_id: number }>("/api/games", {
      method: "POST",
      body: { moveTimeLimit, pointsToWin },
    }),

  availableGames: () => request<AvailableGame[]>("/api/games/available"),

  lobby: () => request<{ games: LobbyGame[] }>("/api/games/lobby"),

  gameState: (gameId: number) => request<GameState>(`/api/games/${gameId}`),

  joinGame: (gameId: number) =>
    request<unknown>(`/api/games/${gameId}/join`, { method: "POST" }),

  leaveGame: (gameId: number) =>
    request<unknown>(`/api/games/${gameId}/leave`, { method: "POST" }),

  cancelGame: (gameId: number) =>
    request<unknown>(`/api/games/${gameId}`, { method: "DELETE" }),

  playCard: (cardId: number) =>
    request<ActionResponse>("/api/games/play-card", {
      method: "POST",
      body: { cardId },
    }),

  declareMarriage: (kingCardId: number, queenCardId: number) =>
    request<ActionResponse>("/api/games/declare-marriage", {
      method: "POST",
      body: { kingCardId, queenCardId },
    }),

  declareSchnapsen: (gameId: number) =>
    request<ActionResponse>(`/api/games/${gameId}/declare-schnapsen`, {
      method: "POST",
    }),

  incomingInvitations: () =>
    request<{ invitations: IncomingInvitation[] }>("/api/invitations/incoming"),

  onlinePlayers: () =>
    request<{ players: OnlinePlayer[] }>("/api/invitations/online"),

  sendInvitation: (
    toLogin: string,
    params?: { moveTimeLimit?: number; pointsToWin?: number },
  ) =>
    request<SendInvitationResult>("/api/invitations", {
      method: "POST",
      body: {
        toLogin,
        moveTimeLimit: params?.moveTimeLimit,
        pointsToWin: params?.pointsToWin,
      },
    }),

  acceptInvitation: (invitationId: number) =>
    request<AcceptInvitationResult>(`/api/invitations/${invitationId}/accept`, {
      method: "POST",
    }),

  declineInvitation: (invitationId: number) =>
    request<unknown>(`/api/invitations/${invitationId}/decline`, {
      method: "POST",
    }),
};
