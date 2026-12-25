import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { Brand } from "./components/Brand";
import { Header } from "./components/Header";
import { MatchEndScreen } from "./components/MatchEndScreen";
import { ProfilePage } from "./components/ProfilePage";
import {
  api,
  ApiError,
  setAccessToken,
  setUnauthorizedHandler,
  type ActionResponse,
  type AvailableGame,
  type Card,
  type GameState,
  type IncomingInvitation,
  type LobbyGame,
  type Player,
} from "./api";
import { clearSession, loadSession, saveSession, type Session } from "./session";
import exitIcon from "../assets/exit.svg";

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback ниже
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

type Page = "auth" | "lobby" | "waiting" | "game" | "profile";
type Modal = "create" | "invite" | "marriage" | "round" | "toast" | null;
type Suit = "♠" | "♥" | "♦" | "♣";
type GameMode = "waiting" | "game";

type MarriagePair = { king: Card; queen: Card };

type RoundSummary = {
  roundId: number;
  roundNumber: number;
  status: string;
  winnerPlayerId: number | null;
  myPlayerId: number;
  myScore: number;
  opponentScore: number;
  opponentLogin: string;
  myRoundsWon: number;
  opponentRoundsWon: number;
  pointsToWin: number;
  endReason: string | null;
  shownAt: number;
};

const readGameParam = (): number | null => {
  try {
    const raw = new URLSearchParams(window.location.search).get("game");
    if (!raw) return null;
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
};

const findMarriagePairs = (cards: Card[]): MarriagePair[] => {
  const pairs: MarriagePair[] = [];
  for (const king of cards.filter((card) => card.rank === "K")) {
    const queen = cards.find(
      (card) => card.rank === "Q" && card.suit === king.suit,
    );
    if (queen) pairs.push({ king, queen });
  }
  return pairs;
};

function PlayedCard({
  card,
  animationDelay,
}: {
  card: Card;
  animationDelay?: number;
}) {
  return (
    <div
      className={`playing-card played-card ${suitClass(card.suit)}`}
      style={
        animationDelay ? { animationDelay: `${animationDelay}ms` } : undefined
      }
    >
      <b>{card.rank}</b>
      <span>{suitSymbol(card.suit)}</span>
      <small>
        {card.rank}
        {suitSymbol(card.suit)}
      </small>
    </div>
  );
}

function TimerRing({
  seconds,
  total,
  className,
}: {
  seconds: number;
  total: number;
  className?: string;
}) {
  const safeTotal = Math.max(1, total);
  const clamped = Math.max(0, Math.min(safeTotal, seconds));
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / safeTotal);
  const display = Math.max(0, Math.ceil(seconds));
  return (
    <span className={`timer-ring ${className ?? ""}`} title={`${display} сек`}>
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle className="timer-ring-bg" cx="22" cy="22" r={radius} />
        <circle
          className="timer-ring-fg"
          cx="22"
          cy="22"
          r={radius}
          style={{
            strokeDasharray: circumference,
            strokeDashoffset: offset,
          }}
        />
      </svg>
      <b>{display}</b>
    </span>
  );
}

const SUIT_SYMBOL: Record<string, Suit> = {
  spades: "♠",
  hearts: "♥",
  diamonds: "♦",
  clubs: "♣",
};
const SUIT_NAME: Record<string, string> = {
  spades: "пики",
  hearts: "черви",
  diamonds: "бубны",
  clubs: "трефы",
};

const suitSymbol = (suit: string): Suit => SUIT_SYMBOL[suit] ?? "♠";
const suitClass = (suit: string) =>
  suit === "hearts" || suit === "diamonds" ? "red" : "";
const initials = (login: string) => (login || "??").slice(0, 2).toUpperCase();

const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
};

const statusText = (status: string) =>
  status === "in_progress"
    ? "идёт игра"
    : status === "game_finished"
      ? "завершена"
      : status === "round_finished"
        ? "раунд завершён"
        : "открыта";

const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message.includes("Шнапс объявляет только победитель последней взятки")
      ? ""
      : error.message
    : "Не удалось связаться с сервером. Проверьте, что бекенд запущен.";

const LOBBY_POLL_MS = 2000;
const WAITING_POLL_MS = 1500;
const GAME_POLL_MS = 1000;
const ROUND_MODAL_MS = 3000;
const ROUND_POLL_DELAY_MS = 1600;

function App() {
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [page, setPage] = useState<Page>(() => (loadSession() ? "lobby" : "auth"));
  const [modal, setModal] = useState<Modal>(null);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState("");

  const [targetPoints, setTargetPoints] = useState(7);
  const [duration, setDuration] = useState(30);

  const [availableGames, setAvailableGames] = useState<AvailableGame[]>([]);
  const [lobbyGames, setLobbyGames] = useState<LobbyGame[]>([]);
  const [incoming, setIncoming] = useState<IncomingInvitation[]>([]);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [lobbyBusy, setLobbyBusy] = useState(false);

  const [gameId, setGameId] = useState<number | null>(null);
  const [gameMode, setGameMode] = useState<GameMode>("waiting");
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [gameError, setGameError] = useState("");
  const [roundSummary, setRoundSummary] = useState<RoundSummary | null>(null);
  const [marriageChoice, setMarriageChoice] = useState<{
    kingCardId: number;
    queenCardId: number;
  } | null>(null);
  const [dragOverTable, setDragOverTable] = useState(false);
  const [draggingCardId, setDraggingCardId] = useState<number | null>(null);
  const [deckCount, setDeckCount] = useState<number | null>(null);
  const [completedTrickView, setCompletedTrickView] = useState<{
    trickId: number;
    cards: Card[];
    winnerPlayerId: number | null;
    winnerLogin: string;
  } | null>(null);
  const [pendingGameId, setPendingGameId] = useState<number | null>(() =>
    readGameParam(),
  );
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [invite, setInvite] = useState("");
  const [inviteFeedback, setInviteFeedback] = useState("");
  const [invitedPlayer, setInvitedPlayer] = useState("");
  const [notice, setNotice] = useState("");

  const login = session?.login ?? "";

  const gameStateRef = useRef<GameState | null>(null);
  const prevStateRef = useRef<GameState | null>(null);
  const timerSyncRef = useRef<{
    remaining: number;
    syncedAt: number;
    roundId: number | null;
  } | null>(null);
  const shownRoundsRef = useRef<Set<number>>(new Set());
  const pollPausedUntilRef = useRef(0);
  const pollGameRef = useRef<(() => Promise<void>) | null>(null);
  const pageRef = useRef(page);
  const autoOpenRef = useRef(false);
  const waitingSwitchRef = useRef(false);
  const linkBusyRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const deckTrackRef = useRef<{
    gameId: number;
    roundId: number;
    completedPlayed: number;
    seenTrickId: number | null;
    known: boolean;
  } | null>(null);
  const seenCompletedTrickRef = useRef<number | null>(null);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  /* ------------------------------ утилиты ------------------------------ */

  const notify = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice("");
    }, 2800);
  }, []);

  const showRoundSummary = useCallback((summary: RoundSummary) => {
    if (shownRoundsRef.current.has(summary.roundId)) return;
    shownRoundsRef.current.add(summary.roundId);
    setRoundSummary({ ...summary, shownAt: Date.now() });
  }, []);

  useEffect(() => {
    if (!roundSummary) return;
    const remaining = Math.max(
      0,
      ROUND_MODAL_MS - (Date.now() - roundSummary.shownAt),
    );
    const timer = window.setTimeout(() => setRoundSummary(null), remaining);
    return () => window.clearTimeout(timer);
  }, [roundSummary]);

  useEffect(() => {
    if (!completedTrickView) return;
    const timer = window.setTimeout(() => setCompletedTrickView(null), 900);
    return () => window.clearTimeout(timer);
  }, [completedTrickView]);

  useEffect(() => {
    if (!gameError) return;
    const timer = window.setTimeout(() => setGameError(""), 8000);
    return () => window.clearTimeout(timer);
  }, [gameError]);

  useEffect(() => {
    if (page !== "game" || gameState?.status !== "in_progress") return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [page, gameState?.status, gameState?.roundId]);

  const endSession = useCallback(() => {
    clearSession();
    setAccessToken(null);
    setSession(null);
    setPage("auth");
    setModal(null);
    setGameId(null);
    setGameState(null);
    setRoundSummary(null);
    setSelected([]);
    setPendingGameId(null);
    prevStateRef.current = null;
    timerSyncRef.current = null;
    setPassword("");
  }, []);

  useEffect(() => {
    setAccessToken(session?.accessToken ?? null);
  }, [session]);

  useEffect(() => {
    setUnauthorizedHandler(endSession);
    return () => setUnauthorizedHandler(null);
  }, [endSession]);

  useEffect(() => {
    if (page === "game" || page === "waiting") return;
    return undefined;
  }, [page]);

  /* ------------------------------ авторизация ------------------------------ */

  const submitAuth = async () => {
    const loginName = username.trim();
    if (!loginName) {
      setError("Введи имя игрока");
      return;
    }
    if (!password) {
      setError("Введи пароль");
      return;
    }
    if (authMode === "register" && password.length < 8) {
      setError("Пароль должен быть не короче 8 символов");
      return;
    }
    setAuthBusy(true);
    setError("");
    try {
      const response =
        authMode === "login"
          ? await api.login(loginName, password)
          : await api.register(loginName, password);
      const next: Session = {
        login: loginName,
        accessToken: response.access_token,
        refreshToken: response.refresh_token,
      };
      saveSession(next);
      setAccessToken(next.accessToken);
      setSession(next);
      setPage("lobby");
      setPassword("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // токен мог уже истечь — локальную сессию всё равно чистим
    }
    endSession();
  };

  const logoutAll = async () => {
    try {
      await api.logoutAll();
    } catch {
      // см. logout
    }
    endSession();
  };

  /* ------------------------------ игра: состояние и поллинг ------------------------------ */

  const applyGameState = useCallback(
    (state: GameState) => {
      const prev = prevStateRef.current;
      const opponentPlayer =
        state.players.find((player) => player.playerId !== state.myPlayerId) ??
        null;
      const mePlayer =
        state.players.find((player) => player.playerId === state.myPlayerId) ??
        null;

      // Итог раунда, который бекенд отдал вместе с авто-стартом нового раунда.
      if (state.lastRound) {
        const lastRound = state.lastRound;
        const myEntry = lastRound.scores.find(
          (score) => score.playerId === state.myPlayerId,
        );
        const opponentEntry = lastRound.scores.find(
          (score) => score.playerId !== state.myPlayerId,
        );
        showRoundSummary({
          roundId: lastRound.roundId,
          roundNumber: lastRound.roundNumber,
          status: lastRound.status,
          winnerPlayerId: lastRound.winnerPlayerId,
          myPlayerId: state.myPlayerId,
          myScore: myEntry?.roundScore ?? 0,
          opponentScore: opponentEntry?.roundScore ?? 0,
          opponentLogin:
            opponentPlayer?.login ?? opponentEntry?.login ?? "Соперник",
          myRoundsWon: mePlayer?.roundsWon ?? 0,
          opponentRoundsWon: opponentPlayer?.roundsWon ?? 0,
          pointsToWin: state.pointsToWin,
          endReason: lastRound.endReason,
          shownAt: Date.now(),
        });
      } else if (
        prev &&
        prev.gameId === state.gameId &&
        prev.myPlayerId === state.myPlayerId &&
        prev.roundId !== null &&
        state.roundId !== null &&
        prev.roundId !== state.roundId &&
        prev.status === "in_progress"
      ) {
        // Новый раунд уже стартовал (его запустил другой клиент), поэтому
        // last_round не пришёл — собираем итог из предыдущего снимка.
        const prevOpponent =
          prev.players.find(
            (player) => player.playerId !== prev.myPlayerId,
          ) ?? null;
        const prevMe =
          prev.players.find(
            (player) => player.playerId === prev.myPlayerId,
          ) ?? null;
        const myDelta =
          (mePlayer?.roundsWon ?? 0) - (prevMe?.roundsWon ?? 0);
        const opponentDelta =
          (opponentPlayer?.roundsWon ?? 0) - (prevOpponent?.roundsWon ?? 0);
        let winnerPlayerId: number | null = null;
        if (myDelta > 0) winnerPlayerId = state.myPlayerId;
        else if (opponentDelta > 0)
          winnerPlayerId = opponentPlayer?.playerId ?? null;
        const tied = winnerPlayerId === null;
        showRoundSummary({
          roundId: prev.roundId,
          roundNumber: prev.roundNumber ?? 1,
          status: tied ? "round_tied" : "round_finished",
          winnerPlayerId,
          myPlayerId: state.myPlayerId,
          myScore: prev.myScore,
          opponentScore: prevOpponent?.roundScore ?? 0,
          opponentLogin: opponentPlayer?.login ?? "Соперник",
          myRoundsWon: mePlayer?.roundsWon ?? 0,
          opponentRoundsWon: opponentPlayer?.roundsWon ?? 0,
          pointsToWin: state.pointsToWin,
          endReason: tied ? "tie" : null,
          shownAt: Date.now(),
        });
      }

      const sameRoundTransition = Boolean(
        prev &&
          prev.gameId === state.gameId &&
          prev.roundId === state.roundId,
      );

      // Анимация завершённой взятки: карта соперника успевает «лечь» на стол,
      // прежде чем стол очистится под новую взятку.
      if (state.lastCompletedTrick) {
        const lastTrick = state.lastCompletedTrick;
        if (seenCompletedTrickRef.current === null && !sameRoundTransition) {
          seenCompletedTrickRef.current = lastTrick.trickId;
        } else if (lastTrick.trickId !== seenCompletedTrickRef.current) {
          seenCompletedTrickRef.current = lastTrick.trickId;
          if (sameRoundTransition) {
            const winner = state.players.find(
              (player) => player.playerId === lastTrick.winnerPlayerId,
            );
            setCompletedTrickView({
              trickId: lastTrick.trickId,
              cards: lastTrick.cards,
              winnerPlayerId: lastTrick.winnerPlayerId,
              winnerLogin:
                winner?.login ??
                (lastTrick.winnerPlayerId === state.myPlayerId
                  ? "Вы"
                  : "Соперник"),
            });
          }
        }
      } else if (!sameRoundTransition) {
        seenCompletedTrickRef.current = null;
        setCompletedTrickView(null);
      }

      // Подсчёт оставшихся в колоде карт (24 всего; 12 на руках в начале раунда).
      // Бекенд не отдаёт число карт в колоде, поэтому считаем по сыгранным взяткам
      // и сохраняем прогресс в localStorage, чтобы пережить перезагрузку страницы.
      if (
        state.roundId !== null &&
        state.status !== "waiting_for_opponent" &&
        state.status !== "game_finished"
      ) {
        const handTotal =
          state.myCards.length + (opponentPlayer?.cardsCount ?? 0);
        const trickCards = state.currentTrick?.cards.length ?? 0;
        const storageKey = `schnapsen.deck.${state.gameId}`;
        let track = deckTrackRef.current;
        if (
          !track ||
          track.gameId !== state.gameId ||
          track.roundId !== state.roundId
        ) {
          let restored: {
            roundId?: number;
            completedPlayed?: number;
            seenTrickId?: number | null;
          } | null = null;
          try {
            const raw = localStorage.getItem(storageKey);
            if (raw) restored = JSON.parse(raw);
          } catch {
            restored = null;
          }
          if (
            restored &&
            restored.roundId === state.roundId &&
            typeof restored.completedPlayed === "number"
          ) {
            track = {
              gameId: state.gameId,
              roundId: state.roundId,
              completedPlayed: restored.completedPlayed,
              seenTrickId: restored.seenTrickId ?? null,
              known: true,
            };
          } else {
            const atStart =
              handTotal + trickCards === 12 && !state.lastCompletedTrick;
            track = {
              gameId: state.gameId,
              roundId: state.roundId,
              completedPlayed: 0,
              seenTrickId: null,
              known: atStart,
            };
          }
          deckTrackRef.current = track;
        }
        const completed = state.lastCompletedTrick;
        if (completed && completed.trickId !== track.seenTrickId) {
          track.completedPlayed += completed.cards.length;
          track.seenTrickId = completed.trickId;
          if (track.known) {
            try {
              localStorage.setItem(
                storageKey,
                JSON.stringify({
                  roundId: track.roundId,
                  completedPlayed: track.completedPlayed,
                  seenTrickId: track.seenTrickId,
                }),
              );
            } catch {
              // localStorage может быть недоступен
            }
          }
        }
        setDeckCount(
          track.known
            ? Math.max(0, 24 - handTotal - trickCards - track.completedPlayed)
            : null,
        );
      } else {
        setDeckCount(null);
      }

      prevStateRef.current = state;
      timerSyncRef.current = {
        remaining: state.remainingSeconds ?? 0,
        syncedAt: Date.now(),
        roundId: state.roundId,
      };
      setGameState(state);
      setNowTick(Date.now());
    },
    [showRoundSummary],
  );

  const openGame = useCallback(
    (id: number, state: GameState | null) => {
      prevStateRef.current = null;
      pollPausedUntilRef.current = 0;
      setGameId(id);
      setModal(null);
      setRoundSummary(null);
      setSelected([]);
      setMarriageChoice(null);
      setGameError("");
      setDraggingCardId(null);
      setDragOverTable(false);
      seenCompletedTrickRef.current = null;
      setCompletedTrickView(null);
      deckTrackRef.current = null;
      setDeckCount(null);
      if (state) applyGameState(state);
      const isWaiting = state?.status === "waiting_for_opponent";
      setGameMode(state && !isWaiting ? "game" : "waiting");
      setPage(state && !isWaiting ? "game" : "waiting");
    },
    [applyGameState],
  );

  const pollGame = useCallback(async () => {
    if (gameId === null) return;
    if (Date.now() < pollPausedUntilRef.current) return;
    try {
      const state = await api.gameState(gameId);
      applyGameState(state);

      if (state.status === "waiting_for_opponent") {
        setGameMode("waiting");
        setPage("waiting");
        return;
      }

      setGameMode("game");
      setPage("game");
      setSelected((current) =>
        current.filter((cardId) =>
          state.myCards.some((card) => card.cardId === cardId),
        ),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (err instanceof ApiError && err.status === 403) {
        notify("Вы больше не участник этой игры");
        setPage("lobby");
        setGameId(null);
        setGameState(null);
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        notify("Игра не найдена или уже закрыта");
        setPage("lobby");
        setGameId(null);
        setGameState(null);
        setRoundSummary(null);
        return;
      }
      setGameError(errorText(err));
    }
  }, [gameId, notify, applyGameState]);

  useEffect(() => {
    pollGameRef.current = pollGame;
  }, [pollGame]);

  useEffect(() => {
    if (gameId === null) return;
    if (page !== "waiting" && page !== "game") return;
    void pollGame();
    const interval = page === "waiting" ? WAITING_POLL_MS : GAME_POLL_MS;
    const timer = window.setInterval(() => void pollGame(), interval);
    return () => window.clearInterval(timer);
  }, [gameId, page, pollGame]);

  /* ------------------------------ лобби ------------------------------ */

  const loadLobby = useCallback(async () => {
    try {
      const [available, lobby, invitations, online] = await Promise.all([
        api.availableGames(),
        api.lobby(),
        api.incomingInvitations(),
        api.onlinePlayers(),
      ]);
      setAvailableGames(available.filter((game) => game.playersCount < 2));
      setLobbyGames(lobby.games);
      setIncoming(invitations.invitations);
      // SQL-функция get_online_players исключает текущего игрока — добавляем его.
      setOnlineCount(online.players.length + 1);

      // Игрок в лобби, для которого уже создана активная игра (например,
      // соперник принял приглашение, а комната пригласившего была закрыта) —
      // автоматически заводим в неё, чтобы второй игрок не остался один.
      const activeGame = lobby.games.find(
        (game) =>
          (game.status === "in_progress" || game.status === "round_finished") &&
          game.playersCount >= 2,
      );
      if (activeGame && pageRef.current === "lobby" && !autoOpenRef.current) {
        autoOpenRef.current = true;
        try {
          const state = await api.gameState(activeGame.gameId);
          if (pageRef.current === "lobby") openGame(activeGame.gameId, state);
        } catch {
          // игра могла успеть завершиться — остаёмся в лобби
        } finally {
          window.setTimeout(() => {
            autoOpenRef.current = false;
          }, 1000);
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401) {
        // лобби не должно засорять экран ошибками сети при поллинге
      }
    }
  }, [openGame]);

  useEffect(() => {
    if (page !== "lobby" && page !== "profile") return;
    void loadLobby();
    const timer = window.setInterval(() => void loadLobby(), LOBBY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [page, loadLobby]);

  // Если игрок ждёт в своей комнате, а соперник принял старое приглашение
  // (например, реванш) и уже создал новую игру — выходим из ожидания
  // и автоматически переходим в игру, где мы уже участник.
  useEffect(() => {
    if (page !== "waiting" || gameId === null) return;
    let cancelled = false;
    const checkAcceptedGame = async () => {
      if (waitingSwitchRef.current) return;
      try {
        const lobby = await api.lobby();
        const active = lobby.games.find(
          (game) =>
            game.gameId !== gameId &&
            (game.status === "in_progress" || game.status === "round_finished") &&
            game.playersCount >= 2,
        );
        if (!active || cancelled) return;
        waitingSwitchRef.current = true;
        const state = await api.gameState(active.gameId);
        if (cancelled) return;
        try {
          await api.cancelGame(gameId);
        } catch {
          // комнату уже могли закрыть
        }
        openGame(active.gameId, state);
        notify(`Соперник принял приглашение — переходим в игру #${active.gameId}`);
      } catch {
        // сеть/поллинг — попробуем на следующем тике
      } finally {
        window.setTimeout(() => {
          waitingSwitchRef.current = false;
        }, 1200);
      }
    };
    void checkAcceptedGame();
    const timer = window.setInterval(() => void checkAcceptedGame(), WAITING_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [page, gameId, openGame, notify]);

  /* ------------------------------ ссылка ?game=ID ------------------------------ */

  useEffect(() => {
    if (pendingGameId === null) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("game")) return;
    params.delete("game");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, [pendingGameId]);

  useEffect(() => {
    if (!session || pendingGameId === null || linkBusyRef.current) return;
    const id = pendingGameId;
    linkBusyRef.current = true;
    void (async () => {
      try {
        const state = await api.gameState(id);
        openGame(id, state);
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          try {
            await api.joinGame(id);
            const state = await api.gameState(id);
            openGame(id, state);
          } catch (joinErr) {
            notify(errorText(joinErr));
          }
        } else if (err instanceof ApiError && err.status === 404) {
          notify("Игра не найдена или уже закрыта");
        } else {
          notify(errorText(err));
        }
      } finally {
        linkBusyRef.current = false;
        setPendingGameId(null);
      }
    })();
  }, [session, pendingGameId, openGame, notify]);

  const createGame = async () => {
    if (lobbyBusy) return;
    setLobbyBusy(true);
    try {
      const created = await api.createGame(duration, targetPoints);
      setModal(null);
      openGame(created.game_id, null);
    } catch (err) {
      notify(errorText(err));
    } finally {
      setLobbyBusy(false);
    }
  };

  const joinGame = async (id: number) => {
    if (lobbyBusy) return;
    setLobbyBusy(true);
    try {
      await api.joinGame(id);
      openGame(id, null);
    } catch (err) {
      notify(errorText(err));
      void loadLobby();
    } finally {
      setLobbyBusy(false);
    }
  };

  const resumeGame = async (game: LobbyGame) => {
    if (lobbyBusy) return;
    setLobbyBusy(true);
    try {
      const state = await api.gameState(game.gameId);
      openGame(game.gameId, state);
    } catch (err) {
      notify(errorText(err));
    } finally {
      setLobbyBusy(false);
    }
  };

  /* ------------------------------ игра: действия ------------------------------ */

  const buildActionRoundSummary = (
    prev: GameState,
    result: ActionResponse,
    playedCardId?: number,
  ): RoundSummary | null => {
    if (prev.roundId === null) return null;
    if (result.status !== "round_finished" && result.status !== "round_tied") {
      return null;
    }
    const prevOpponent =
      prev.players.find((player) => player.playerId !== prev.myPlayerId) ?? null;
    const prevMe =
      prev.players.find((player) => player.playerId === prev.myPlayerId) ?? null;
    const winnerPlayerId =
      result.status === "round_tied" ? null : (result.winner_player_id ?? null);

    let myScore = prev.myScore;
    let opponentScore = prevOpponent?.roundScore ?? 0;

    if (result.status === "round_tied") {
      const tiedScore = result.round_score_1 ?? myScore;
      myScore = tiedScore;
      opponentScore = result.round_score_2 ?? tiedScore;
    } else if (playedCardId !== undefined) {
      const played = prev.myCards.find((card) => card.cardId === playedCardId);
      const trick = prev.currentTrick;
      if (played && trick && trick.cards.length > 0) {
        const trickPoints =
          played.points + trick.cards.reduce((sum, card) => sum + card.points, 0);
        if (trick.isMarriage && trick.cards.length >= 2) {
          // Отвечаю на марьяж соперника: бонус всегда получает объявивший (соперник).
          const king = trick.cards.find((card) => card.rank === "K");
          const marriageSuit = king?.suit ?? trick.cards[0].suit;
          opponentScore += marriageSuit === prev.trumpSuit ? 40 : 20;
        }
        if (winnerPlayerId === prev.myPlayerId) myScore += trickPoints;
        else if (winnerPlayerId !== null) opponentScore += trickPoints;
      }
    }

    let myRoundsWon = prevMe?.roundsWon ?? 0;
    let opponentRoundsWon = prevOpponent?.roundsWon ?? 0;
    if (winnerPlayerId === prev.myPlayerId) myRoundsWon += 1;
    else if (winnerPlayerId !== null && winnerPlayerId === prevOpponent?.playerId)
      opponentRoundsWon += 1;

    return {
      roundId: prev.roundId,
      roundNumber: prev.roundNumber ?? 1,
      status: result.status,
      winnerPlayerId,
      myPlayerId: prev.myPlayerId,
      myScore,
      opponentScore,
      opponentLogin: prevOpponent?.login ?? "Соперник",
      myRoundsWon,
      opponentRoundsWon,
      pointsToWin: prev.pointsToWin,
      endReason: result.status === "round_tied" ? "tie" : null,
      shownAt: Date.now(),
    };
  };

  const pauseAndSchedulePoll = () => {
    const until = Date.now() + ROUND_POLL_DELAY_MS;
    pollPausedUntilRef.current = until;
    window.setTimeout(() => {
      if (pollPausedUntilRef.current !== until) return;
      pollPausedUntilRef.current = 0;
      void pollGameRef.current?.();
    }, ROUND_POLL_DELAY_MS + 30);
  };

  const runGameAction = async (
    action: () => Promise<ActionResponse>,
    success?: string,
    summarize?: (result: ActionResponse) => RoundSummary | null,
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    setGameError("");
    try {
      const result = await action();
      if (success) notify(success);
      setSelected([]);
      const summary = summarize ? summarize(result) : null;
      if (summary) {
        showRoundSummary(summary);
        // Даём другому клиенту первым опросить состояние и получить last_round,
        // а сами показываем итог, посчитанный по ответу действия.
        pauseAndSchedulePoll();
      } else {
        await pollGame();
      }
    } catch (err) {
      setGameError(errorText(err));
    } finally {
      setActionBusy(false);
    }
  };

  const playCard = (cardId: number) => {
    const prev = gameStateRef.current;
    return runGameAction(
      () => api.playCard(cardId),
      undefined,
      (result) => (prev ? buildActionRoundSummary(prev, result, cardId) : null),
    );
  };

  const doSchnaps = () => {
    if (gameId === null) return;
    const prev = gameStateRef.current;
    void runGameAction(
      () => api.declareSchnapsen(gameId),
      "Шнапс объявлен",
      (result) => (prev ? buildActionRoundSummary(prev, result) : null),
    );
  };

  const declareMarriage = (kingCardId: number, queenCardId: number) =>
    runGameAction(
      () => api.declareMarriage(kingCardId, queenCardId),
      "Марьяж объявлен",
    );

  const resetGameView = () => {
    setGameId(null);
    setGameState(null);
    setRoundSummary(null);
    setSelected([]);
    setMarriageChoice(null);
    prevStateRef.current = null;
    timerSyncRef.current = null;
    pollPausedUntilRef.current = 0;
    seenCompletedTrickRef.current = null;
    setCompletedTrickView(null);
    deckTrackRef.current = null;
    setDeckCount(null);
  };

  const leaveGame = async () => {
    if (gameId === null) return;
    const mode = gameMode;
    try {
      if (mode === "waiting") {
        await api.cancelGame(gameId);
      } else {
        await api.leaveGame(gameId);
      }
    } catch {
      // комната могла уже исчезнуть — главное вернуться в лобби
    }
    resetGameView();
    setPage("lobby");
  };

  const rematch = async () => {
    const current = gameStateRef.current;
    const opponentLogin =
      current?.players.find(
        (player) => player.playerId !== current.myPlayerId,
      )?.login ?? opponent?.login;
    if (!opponentLogin) {
      notify("Не удалось определить соперника для реванша");
      return;
    }
    const params = current
      ? {
          moveTimeLimit: current.moveTimeLimit,
          pointsToWin: current.pointsToWin,
        }
      : undefined;
    const finishedGameId = gameId;
    resetGameView();
    setPage("lobby");
    if (finishedGameId !== null) {
      try {
        await api.leaveGame(finishedGameId);
      } catch {
        // завершённая игра уже могла быть закрыта
      }
    }
    try {
      const result = await api.sendInvitation(opponentLogin, params);
      if (result.status === "matched" && result.gameId !== null) {
        notify("Взаимное приглашение — реванш начался!");
        openGame(result.gameId, null);
      } else if (result.status === "offline") {
        notify(`${opponentLogin} не в сети — передайте ему ссылку на игру`);
      } else {
        setInvitedPlayer(opponentLogin);
        notify(`Приглашение на реванш отправлено игроку ${opponentLogin}`);
      }
      void loadLobby();
    } catch (err) {
      notify(errorText(err));
    }
  };

  /* ------------------------------ приглашения ------------------------------ */

  const sendInvite = async () => {
    const target = invite.trim();
    if (!target) return;
    const params = gameState
      ? {
          moveTimeLimit: gameState.moveTimeLimit,
          pointsToWin: gameState.pointsToWin,
        }
      : undefined;
    try {
      const result = await api.sendInvitation(target, params);
      setInvite("");
      if (result.status === "matched" && result.gameId !== null) {
        setModal(null);
        notify("Взаимное приглашение — игра началась!");
        openGame(result.gameId, null);
      } else if (result.status === "offline") {
        notify(`${target} не в сети — передайте ему ссылку на игру`);
      } else {
        setInvitedPlayer(target);
        notify(`Приглашение отправлено игроку ${target}`);
      }
      void loadLobby();
    } catch (err) {
      setInviteFeedback(errorText(err));
    }
  };

  const acceptInvitation = async (invitationId: number) => {
    try {
      const result = await api.acceptInvitation(invitationId);
      openGame(result.gameId, null);
    } catch (err) {
      notify(errorText(err));
      void loadLobby();
    }
  };

  const declineInvitation = async (invitationId: number) => {
    try {
      await api.declineInvitation(invitationId);
      notify("Приглашение отклонено");
      void loadLobby();
    } catch (err) {
      notify(errorText(err));
    }
  };

  /* ------------------------------ производные данные ------------------------------ */

  const opponent = useMemo(() => {
    if (!gameState) return null;
    return gameState.players.find((player) => player.playerId !== gameState.myPlayerId) ?? null;
  }, [gameState]);

  const me = useMemo(() => {
    if (!gameState) return null;
    return gameState.players.find((player) => player.playerId === gameState.myPlayerId) ?? null;
  }, [gameState]);

  const sortedHandCards = useMemo(() => {
    const cards = gameState?.myCards ?? [];
    const trumpSuit = gameState?.trumpSuit;
    if (!trumpSuit) return cards;
    return [...cards].sort(
      (a, b) => Number(a.suit === trumpSuit) - Number(b.suit === trumpSuit),
    );
  }, [gameState?.myCards, gameState?.trumpSuit]);

  const marriagePairs = useMemo(
    () => (gameState ? findMarriagePairs(gameState.myCards) : []),
    [gameState],
  );
  const chosenMarriagePair =
    marriagePairs.find(
      (pair) =>
        pair.king.cardId === marriageChoice?.kingCardId &&
        pair.queen.cardId === marriageChoice?.queenCardId,
    ) ?? null;

  const trick = gameState?.currentTrick ?? null;
  const marriagePending = Boolean(trick?.isMarriage && trick.cards.length >= 2);
  const canDeclareSchnaps = Boolean(
    gameState &&
      gameState.status === "in_progress" &&
      gameState.isMyTurn &&
      !gameState.currentTrick &&
      gameState.lastCompletedTrick !== null &&
      gameState.lastCompletedTrick.cards.length >= 2 &&
      gameState.lastCompletedTrick.winnerPlayerId === gameState.myPlayerId,
  );

  const matchFinished =
    gameState?.status === "game_finished" && gameState.winnerPlayerId !== null;
  const myVictory = Boolean(
    matchFinished && gameState && gameState.winnerPlayerId === gameState.myPlayerId,
  );

  const timerSync = timerSyncRef.current;
  const secondsExact =
    gameState &&
    gameState.status === "in_progress" &&
    timerSync &&
    timerSync.roundId === gameState.roundId
      ? Math.max(
          0,
          timerSync.remaining - (nowTick - timerSync.syncedAt) / 1000,
        )
      : (gameState?.remainingSeconds ?? 0);
  const timerUrgent = secondsExact <= 5;
  const timerTotal = Math.max(1, gameState?.moveTimeLimit ?? 30);

  const toggleCard = (cardId: number) => {
    setSelected((current) =>
      current.includes(cardId)
        ? current.filter((id) => id !== cardId)
        : [...current, cardId],
    );
  };

  const openMarriageModal = () => {
    const chosenKing = selected
      .map((id) => gameState?.myCards.find((card) => card.cardId === id))
      .find((card) => card?.rank === "K");
    const chosenQueen = selected
      .map((id) => gameState?.myCards.find((card) => card.cardId === id))
      .find((card) => card?.rank === "Q");
    if (chosenKing && chosenQueen && chosenKing.suit === chosenQueen.suit) {
      setMarriageChoice({
        kingCardId: chosenKing.cardId,
        queenCardId: chosenQueen.cardId,
      });
    } else {
      setMarriageChoice(null);
    }
    setModal("marriage");
  };

  const handleDropOnTable = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragOverTable(false);
    const raw =
      event.dataTransfer.getData("text/plain") || String(draggingCardId ?? "");
    setDraggingCardId(null);
    const cardId = Number(raw);
    if (
      !Number.isInteger(cardId) ||
      !gameState ||
      !gameState.isMyTurn ||
      actionBusy
    ) {
      return;
    }
    if (!gameState.myCards.some((card) => card.cardId === cardId)) return;
    void playCard(cardId);
  };

  /* ------------------------------ экраны ------------------------------ */

  if (page === "auth")
    return (
      <>
        <main className="auth-page">
          <section className="auth-story">
            <Brand />
            <div className="story-copy">
              <span className="eyebrow">КЛАССИКА, КОТОРАЯ ЗАТЯГИВАЕТ</span>
              <h1>
                Одна колода.
                <br />
                <em>66 очков.</em>
                <br />
                Только ты и соперник.
              </h1>
              <p>
                Проверь тактику в карточной дуэли. Собирай взятки, объявляй
                марьяж и успей сказать «Шнапс».
              </p>
              <div className="story-stats">
                <div>
                  <b>24</b>
                  <span>карты в колоде</span>
                </div>
                <div>
                  <b>1 × 1</b>
                  <span>формат игры</span>
                </div>
                <div>
                  <b>66</b>
                  <span>очков до победы</span>
                </div>
              </div>
            </div>
            <div className="playing-cards" aria-hidden="true">
              <div className="decor-card decor-a">
                <b>A</b>
                <span>♥</span>
              </div>
              <div className="decor-card decor-k">
                <b>K</b>
                <span>♠</span>
              </div>
              <div className="decor-card decor-66">
                <b>66</b>
                <span>ШНАПС</span>
              </div>
            </div>
          </section>
          <section className="auth-panel">
            <div className="auth-box">
              <div className="mobile-brand">
                <Brand />
              </div>
              <span className="eyebrow">РАДЫ ВИДЕТЬ ТЕБЯ</span>
              <h2>
                {authMode === "login" ? "С возвращением" : "Создать аккаунт"}
              </h2>
              <p className="muted">
                {authMode === "login"
                  ? "Войди, чтобы продолжить игру"
                  : "Пара минут — и можно играть"}
              </p>
              <div className="tabs">
                <button
                  className={authMode === "login" ? "active" : ""}
                  onClick={() => {
                    setAuthMode("login");
                    setError("");
                  }}
                >
                  Войти
                </button>
                <button
                  className={authMode === "register" ? "active" : ""}
                  onClick={() => {
                    setAuthMode("register");
                    setError("");
                  }}
                >
                  Регистрация
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitAuth();
                }}
              >
                <label className="field-label">Имя игрока</label>
                <input
                  className="text-input"
                  value={username}
                  autoComplete="username"
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Например, card_master"
                />
                <label className="field-label">Пароль</label>
                <div className="password-field">
                  <input
                    className="text-input"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    autoComplete={authMode === "login" ? "current-password" : "new-password"}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Не менее 8 символов"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? "Скрыть" : "Показать"}
                  </button>
                </div>
                {error && <div className="form-error">{error}</div>}
                <button
                  className="button primary wide"
                  type="submit"
                  disabled={authBusy}
                >
                  {authBusy
                    ? "Подождите…"
                    : authMode === "login"
                      ? "Войти в игру"
                      : "Создать аккаунт"}{" "}
                  <span>→</span>
                </button>
              </form>
            </div>
            <div className="auth-bottom">
              Продолжая, ты соглашаешься играть честно и с удовольствием.
            </div>
          </section>
        </main>
      </>
    );

  const sortedIncoming = incoming;
  const myActiveGame = lobbyGames.find(
    (game) =>
      (game.status === "in_progress" || game.status === "round_finished") &&
      game.playersCount >= 2,
  );
  const myOpenGame = lobbyGames.find(
    (game) => game.status === "waiting_for_opponent" && game.playersCount === 1,
  );
  // В «Открытых играх» — только чужие комнаты с одним игроком.
  // Своя открытая комната показывается отдельной строкой «ваша комната».
  const openRooms = availableGames.filter(
    (game) =>
      game.playersCount < 2 &&
      game.gameId !== myOpenGame?.gameId &&
      !game.players.some((player) => player.login === login),
  );
  return (
    <>
      <div className="app-shell">
        {page !== "waiting" && page !== "game" && (
          <Header
            login={login}
            onHome={() => setPage("lobby")}
            onProfile={() => setPage("profile")}
          />
        )}
        {page === "profile" && (
          <ProfilePage
            login={login}
            history={lobbyGames.filter(
              (game) => game.status === "game_finished",
            )}
            onBack={() => setPage("lobby")}
            onLogout={() => void logout()}
            onLogoutAll={() => void logoutAll()}
          />
        )}
        {page === "lobby" && (
          <main className="lobby-layout">
            <section className="lobby-main">
              <section className="panel invite-panel">
                <label htmlFor="invite-id">Пригласить игрока по логину</label>
                <form
                  className="invite-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendInvite();
                  }}
                >
                  <input
                    id="invite-id"
                    className="text-input"
                    placeholder="логин игрока"
                    value={invite}
                    onChange={(e) => {
                      setInvite(e.target.value);
                      setInviteFeedback("");
                    }}
                  />
                  <button className="button primary" disabled={!invite.trim()}>
                    Отправить
                  </button>
                </form>
              </section>
              <section className="panel incoming-panel">
                <h3>Входящие приглашения · {sortedIncoming.length}</h3>
                {sortedIncoming.length === 0 && (
                  <div className="incoming-row">
                    <span className="incoming-details">
                      <b>Пока приглашений нет</b>
                      <small>
                        Пригласите игрока по логину — он увидит его здесь
                      </small>
                    </span>
                  </div>
                )}
                {sortedIncoming.map((invitation) => (
                  <div className="incoming-row" key={invitation.invitationId}>
                    <span className="incoming-avatar blue">
                      {initials(invitation.fromLogin)}
                    </span>
                    <span className="incoming-details">
                      <b>{invitation.fromLogin} приглашает вас</b>
                      <small>сыграть партию в Шнапс 66</small>
                    </span>
                    <button
                      className="button accept"
                      onClick={() => void acceptInvitation(invitation.invitationId)}
                    >
                      Принять
                    </button>
                    <button
                      className="button decline"
                      onClick={() => void declineInvitation(invitation.invitationId)}
                    >
                      Отклонить
                    </button>
                  </div>
                ))}
              </section>
              <section className="panel games-panel">
                <div className="panel-heading">
                  <h3>Открытые игры</h3>
                  <button
                    className="button primary"
                    onClick={() => setModal("create")}
                  >
                    + Создать игру
                  </button>
                </div>
                <div className="game-table">
                  <div className="game-table-head">
                    <span>ID</span>
                    <span>Таймер</span>
                    <span>До победы</span>
                    <span>Игроки</span>
                    <span>Статус</span>
                    <span />
                  </div>
                  {myOpenGame && (
                    <div className="game-table-row" key={`mine-${myOpenGame.gameId}`}>
                      <b className="game-id">#{myOpenGame.gameId}</b>
                      <span>◴ {myOpenGame.moveTimeLimit} сек</span>
                      <span>♟ {myOpenGame.pointsToWin}</span>
                      <span>
                        {myOpenGame.playersCount}/2
                      </span>
                      <span className="table-status available">ваша комната</span>
                      <button
                        className="button join"
                        onClick={() => void resumeGame(myOpenGame)}
                      >
                        Вернуться
                      </button>
                    </div>
                  )}
                  {openRooms.length === 0 && !myOpenGame && (
                    <div className="game-table-row">
                      <span className="table-status">Нет открытых игр</span>
                    </div>
                  )}
                  {openRooms.map((game) => (
                    <div className="game-table-row" key={game.gameId}>
                      <b className="game-id">#{game.gameId}</b>
                      <span>◴ {game.moveTimeLimit} сек</span>
                      <span>♟ {game.pointsToWin}</span>
                      <span>{game.playersCount}/2</span>
                      <span className="table-status available">открыта</span>
                      <button
                        className="button join"
                        disabled={lobbyBusy}
                        onClick={() => void joinGame(game.gameId)}
                      >
                        Присоединиться
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </section>
            <aside className="lobby-side">
              <section className="panel online-panel">
                <span className="online-panel-dot" />
                <span className="online-panel-text">
                  <b>Игроков онлайн</b>
                  <small>сейчас в сети</small>
                </span>
                <strong>{onlineCount ?? "…"}</strong>
              </section>
              <section className="panel lobby-rules">
                <div className="rules-head">
                  <h3>Правила игры</h3>
                  <button
                    type="button"
                    className="text-action rules-more"
                    onClick={() => setModal("toast")}
                  >
                    Подробнее →
                  </button>
                </div>
                <p>Цель — первым набрать <b>66 очков</b> во взятках.</p>
                <div className="rules-values" aria-label="Стоимость карт">
                  <span><b>A</b> 11</span>
                  <span><b>10</b> 10</span>
                  <span><b>K</b> 4</span>
                  <span><b>Q</b> 3</span>
                  <span><b>J</b> 2</span>
                  <span><b>9</b> 0</span>
                </div>
                <p>Взятку берёт старшая карта ведущей масти или козырь.</p>
                <p>Марьяж K+Q: 20 очков, козырный — 40 и меняет козырь.</p>
                <p>66+ после взятки — объяви «Шнапс!»</p>
              </section>
              {myActiveGame && (
                <section className="panel resume-panel">
                  <button
                    className="button secondary wide"
                    onClick={() => void resumeGame(myActiveGame)}
                  >
                    Продолжить игру #{myActiveGame.gameId} →
                  </button>
                </section>
              )}
            </aside>
          </main>
        )}
        {page === "waiting" && (
          <main className="waiting-page">
            <section className="panel waiting-card">
              <div className="waiting-spinner" />
              <h1>Ожидание второго игрока...</h1>
              <div className="waiting-params">
                <span>◉ Лимит: {gameState?.moveTimeLimit ?? duration} сек</span>
                <span>♟ До победы: {gameState?.pointsToWin ?? targetPoints}</span>
              </div>
              <div className="waiting-players">
                <div className="waiting-player ready-player">
                  <span className="avatar large">{initials(login)}</span>
                  <span>
                    <b>{login} (вы)</b>
                    <small>пригласите друга по ссылке</small>
                  </span>
                  <span className="ready-label">ГОТОВ</span>
                </div>
                <div className="waiting-player empty-player">
                  <span className="avatar large">♙</span>
                  <span>
                    <b>Ожидание...</b>
                    <small>Слот свободен — отправь ссылку другу</small>
                  </span>
                  <span className="waiting-indicator">
                    <i />
                    ждём
                  </span>
                  <button
                    className="button accept"
                    onClick={() => setModal("invite")}
                  >
                    Пригласить игрока
                  </button>
                </div>
              </div>
              <div className="share-link">
                <code>
                  {`${window.location.origin}/?game=${gameId ?? ""}`}
                </code>
                <button
                  onClick={() => {
                    const link = `${window.location.origin}/?game=${gameId ?? ""}`;
                    void copyTextToClipboard(link).then((copied) => {
                      notify(
                        copied
                          ? "Ссылка скопирована"
                          : "Не удалось скопировать ссылку",
                      );
                    });
                  }}
                >
                  Копировать
                </button>
              </div>
              <button
                className="button secondary wide leave-action"
                onClick={() => void leaveGame()}
              >
                Выйти из игры
              </button>
              {gameError && <div className="form-error">{gameError}</div>}
            </section>
          </main>
        )}
        {page === "game" && gameState && (
          <main className="game-page">
            <section className="game-opponent-bar">
              <div className="opponent-mini">
                <span className="opponent-avatar">
                  {initials(opponent?.login ?? "??")}
                </span>
                <span className="opponent-name">
                  <b>{opponent?.login ?? "Соперник"}</b>
                  <small>
                    {gameState.status === "in_progress"
                      ? gameState.isMyTurn
                        ? "соперник ждёт"
                        : "думает..."
                      : "раунд завершён"}
                  </small>
                </span>
                {gameState.status === "in_progress" && !gameState.isMyTurn && (
                  <TimerRing
                    seconds={secondsExact}
                    total={timerTotal}
                    className={`opponent-timer-ring ${timerUrgent ? "urgent" : ""}`}
                  />
                )}
              </div>
              <div className="opponent-deck">
                {Array.from({ length: Math.min(6, opponent?.cardsCount ?? 0) }, (_, i) => (
                  <div className="card-back" key={i}>
                    <b>66</b>
                  </div>
                ))}
              </div>
              <div className="opponent-total">
                <div className="match-points">
                  <small>ПОБЕДЫ В РАУНДАХ</small>
                  <b>
                    <span>Вы {me?.roundsWon ?? 0}</span>
                    <i>:</i>
                    <span>
                      {opponent?.roundsWon ?? 0} {opponent?.login ?? ""}
                    </span>
                  </b>
                </div>
              </div>
            </section>
            <div className="table-layout">
              <aside className="game-side">
                <section className="panel opponent-card">
                  <div className="opponent-avatar">
                    {initials(opponent?.login ?? "??")}
                  </div>
                  <span>
                    <b>{opponent?.login ?? "Соперник"}</b>
                    <small>
                      <i /> {gameState.isMyTurn ? "Ждёт хода" : "Ход соперника"}
                    </small>
                  </span>
                  <span className="opponent-points">
                    {opponent?.roundScore ?? 0} <small>очков</small>
                  </span>
                </section>
                <section className="panel trump-panel">
                  <span className="eyebrow">КОЗЫРЬ</span>
                  <div
                    className={`trump-suit ${suitClass(gameState.trumpSuit ?? "")}`}
                  >
                    {suitSymbol(gameState.trumpSuit ?? "spades")}
                  </div>
                  <div className="deck-panel">
                    <div className="round-label">
                      Раунд: {gameState.roundNumber ?? 1}
                    </div>
                    <div
                      className={`deck-visual ${
                        deckCount === 0 ? "empty" : ""
                      }`}
                      aria-label={
                        deckCount === 0 ? "Колода пуста" : "Колода"
                      }
                    >
                      {deckCount === null ? (
                        <span className="deck-unknown">?</span>
                      ) : deckCount > 0 ? (
                        Array.from({ length: Math.min(deckCount, 12) }, (_, i) => (
                          <i className="deck-mini-card" key={i} />
                        ))
                      ) : (
                        <span className="deck-empty-label">Колода пуста</span>
                      )}
                    </div>
                  </div>
                </section>
                <section className="panel round-score">
                  <h3>Очки в раунде</h3>
                  <div className="score-line">
                    <span>Ты</span>
                    <b>{gameState.myScore}</b>
                  </div>
                  <div className="score-line">
                    <span>{opponent?.login ?? "Соперник"}</span>
                    <b>{opponent?.roundScore ?? 0}</b>
                  </div>
                  <div className="score-progress">
                    <i
                      style={{
                        width: `${Math.min(100, Math.round((gameState.myScore / 66) * 100))}%`,
                      }}
                    />
                  </div>
                  <small>
                    До Шнапса тебе {Math.max(0, 66 - gameState.myScore)} очков
                  </small>
                  <small className="match-target">
                    Игра до {gameState.pointsToWin}{" "}
                    {plural(gameState.pointsToWin, "победы", "побед", "побед")}
                  </small>
                </section>
              </aside>
              <section
                className={`felt-table ${dragOverTable ? "drop-active" : ""}`}
                onDragOver={(e) => {
                  if (!gameState.isMyTurn || actionBusy) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (!dragOverTable) setDragOverTable(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    return;
                  }
                  setDragOverTable(false);
                }}
                onDrop={handleDropOnTable}
              >
                <div className="table-top">
                  <span className="turn-dot" />
                  {gameState.status === "in_progress"
                    ? gameState.isMyTurn
                      ? "Ваш ход"
                      : "Ход соперника"
                    : "Раунд завершён"}
                </div>
                <div className="opponent-hand" />
                {completedTrickView ? (
                  <div
                    className={`trick-area completed-trick ${
                      completedTrickView.cards.length >= 3 ? "marriage-trick" : ""
                    }`}
                  >
                    {completedTrickView.cards.length >= 3 ? (
                      <div className="trick-group">
                        {completedTrickView.cards.map((card, index) => (
                          <PlayedCard
                            key={`${completedTrickView.trickId}-${card.cardId}`}
                            card={card}
                            animationDelay={index * 90}
                          />
                        ))}
                      </div>
                    ) : (
                      <>
                        <div className="trick-card">
                          {completedTrickView.cards[0] && (
                            <PlayedCard
                              key={`${completedTrickView.trickId}-${completedTrickView.cards[0].cardId}`}
                              card={completedTrickView.cards[0]}
                            />
                          )}
                        </div>
                        <span className="versus">VS</span>
                        <div className="trick-card">
                          {completedTrickView.cards[1] && (
                            <PlayedCard
                              key={`${completedTrickView.trickId}-${completedTrickView.cards[1].cardId}`}
                              card={completedTrickView.cards[1]}
                              animationDelay={90}
                            />
                          )}
                        </div>
                      </>
                    )}
                    <div className="trick-winner-label">
                      Взятка за {completedTrickView.winnerLogin}
                    </div>
                  </div>
                ) : marriagePending && trick ? (
                  <div className="trick-area marriage-trick">
                    <div className="trick-group">
                      {trick.cards.map((card) => (
                        <PlayedCard key={card.cardId} card={card} />
                      ))}
                    </div>
                    <span className="versus">VS</span>
                    <div className="trick-card">
                      <div className="playing-card played-card muted-card">
                        <span>{gameState.isMyTurn ? "Ваш ответ" : "Соперник"}</span>
                        <small>
                          {gameState.isMyTurn ? "побейте или ответьте" : "отвечает..."}
                        </small>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="trick-area">
                    <div className="trick-card">
                      {trick?.cards[0] ? (
                        <PlayedCard key={trick.cards[0].cardId} card={trick.cards[0]} />
                      ) : (
                        <div className="playing-card played-card muted-card">
                          <span>Стол</span>
                          <small>пусто</small>
                        </div>
                      )}
                    </div>
                    <span className="versus">VS</span>
                    <div className="trick-card">
                      {trick?.cards[1] ? (
                        <PlayedCard key={trick.cards[1].cardId} card={trick.cards[1]} />
                      ) : gameState.isMyTurn ? (
                        <div className="playing-card played-card muted-card">
                          <span>Ваш слот</span>
                          <small>Ваш ход!</small>
                        </div>
                      ) : (
                        <div className="playing-card played-card muted-card">
                          <span>Соперник</span>
                          <small>ждём ход</small>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>
              <aside className="game-side game-side-right">
                <section className="panel game-hints">
                  <span className="eyebrow">ПОДСКАЗКИ</span>
                  <div
                    className={`hint-turn ${
                      gameState.isMyTurn && gameState.status === "in_progress"
                        ? "mine"
                        : ""
                    }`}
                  >
                    <b>
                      {gameState.status === "in_progress"
                        ? gameState.isMyTurn
                          ? "Ваш ход"
                          : "Ход соперника"
                        : "Раунд завершён"}
                    </b>
                    <small>
                      {gameState.status !== "in_progress"
                        ? "Дождитесь следующего раунда"
                        : gameState.isMyTurn
                          ? "Выберите карту или перетащите её на стол"
                          : "Соперник выбирает карту"}
                    </small>
                  </div>
                  <h4>Цель</h4>
                  <p>
                    Первым набрать <b>66</b> очков во взятках.
                  </p>
                  <h4>Стоимость карт</h4>
                  <div className="rules-values hint-values" aria-label="Стоимость карт">
                    <span><b>A</b> 11</span>
                    <span><b>10</b> 10</span>
                    <span><b>K</b> 4</span>
                    <span><b>Q</b> 3</span>
                    <span><b>J</b> 2</span>
                    <span><b>9</b> 0</span>
                  </div>
                  <h4>Взятка</h4>
                  <p>
                    Берёт старшая карта ведущей масти или козырь.
                  </p>
                  <h4>Марьяж</h4>
                  <p>
                    Король + дама одной масти: <b>20</b> очков, козырный —{" "}
                    <b>40</b>. Можно объявить и при пустой колоде; козырь
                    меняется со следующей взятки.
                  </p>
                  <h4>Шнапс</h4>
                  <p>
                    После взятки с <b>66+</b> очками объявите «Шнапс» — раунд
                    сразу за вами.
                  </p>
                </section>
              </aside>
            </div>
            <section className="hand-area">
              <div className="hand-head">
                <div className="current-player">
                  <span className="player-avatar">{initials(login)}</span>
                  {gameState.isMyTurn && gameState.status === "in_progress" && (
                    <TimerRing
                      seconds={secondsExact}
                      total={timerTotal}
                      className={timerUrgent ? "urgent" : ""}
                    />
                  )}
                  <span>
                    <b>{login} (вы)</b>
                  </span>
                </div>
              </div>
              <div className="hand-center">
              <div className="hand-cards">
                {sortedHandCards.map((card: Card, index: number) => (
                  <button
                    key={`${gameState.roundId ?? 0}-${card.cardId}`}
                    className={`playing-card hand-card ${suitClass(card.suit)} ${
                      selected.includes(card.cardId) ? "chosen" : ""
                    } ${draggingCardId === card.cardId ? "dragging" : ""}`}
                    style={{ animationDelay: `${Math.min(index, 6) * 35}ms` }}
                    onClick={() => toggleCard(card.cardId)}
                    disabled={!gameState.isMyTurn || actionBusy}
                    draggable={gameState.isMyTurn && !actionBusy}
                    onDragStart={(e) => {
                      if (!gameState.isMyTurn || actionBusy) {
                        e.preventDefault();
                        return;
                      }
                      e.dataTransfer.setData("text/plain", String(card.cardId));
                      e.dataTransfer.effectAllowed = "move";
                      setDraggingCardId(card.cardId);
                    }}
                    onDragEnd={() => {
                      setDraggingCardId(null);
                      setDragOverTable(false);
                    }}
                    aria-label={`${card.rank} ${suitSymbol(card.suit)}`}
                    aria-pressed={selected.includes(card.cardId)}
                  >
                    <b>{card.rank}</b>
                    <span>{suitSymbol(card.suit)}</span>
                    <small>
                      {card.rank}
                      {suitSymbol(card.suit)}
                    </small>
                  </button>
                ))}
              </div>
              <div className="game-actions">
                <button
                  className="button primary"
                  disabled={
                    selected.length !== 1 || !gameState.isMyTurn || actionBusy
                  }
                  onClick={() => {
                    if (selected.length === 1) void playCard(selected[0]);
                  }}
                >
                  Сыграть карту <span>→</span>
                </button>
                <button
                  className={`button schnaps-button ${
                    canDeclareSchnaps ? "can-declare" : ""
                  }`}
                  disabled={actionBusy || !canDeclareSchnaps}
                  onClick={doSchnaps}
                >
                  Объявить «Шнапс»
                </button>
                <button
                  className="button marriage-action"
                  disabled={
                    marriagePairs.length === 0 ||
                    !gameState.isMyTurn ||
                    actionBusy ||
                    marriagePending ||
                    (trick !== null && trick.cards.length === 1)
                  }
                  onClick={openMarriageModal}
                  title={
                    marriagePairs.length === 0
                      ? "Нет короля и дамы одной масти"
                      : "Объявить марьяж"
                  }
                >
                  Марьяж
                </button>
                <button
                  className="button game-exit-button"
                  onClick={() => void leaveGame()}
                  aria-label="Выйти из игры"
                  title="Выйти из игры"
                >
                  <img className="exit-icon" src={exitIcon} alt="" />
                </button>
              </div>
              </div>
            </section>
            {gameError && (
              <div className="game-alert" role="alert">
                <span className="game-alert-icon">⚠</span>
                <span className="game-alert-text">{gameError}</span>
                <button
                  type="button"
                  className="game-alert-close"
                  onClick={() => setGameError("")}
                  aria-label="Закрыть предупреждение"
                >
                  ×
                </button>
              </div>
            )}
          </main>
        )}
        {matchFinished && gameState && (
          <MatchEndScreen
            result={myVictory ? "victory" : "defeat"}
            mePoints={me?.roundsWon ?? 0}
            opponentPoints={opponent?.roundsWon ?? 0}
            targetPoints={gameState.pointsToWin}
            roundsPlayed={gameState.roundNumber ?? 0}
            onLobby={() => {
              resetGameView();
              setPage("lobby");
            }}
            onRematch={() => void rematch()}
          />
        )}
        {roundSummary && !matchFinished && (
          <div className="modal-overlay">
            <section
              className="modal-card round-modal-card"
              key={roundSummary.roundId}
            >
              <button
                className="modal-x round-modal-close"
                onClick={() => setRoundSummary(null)}
                aria-label="Закрыть результаты раунда"
              >
                ×
              </button>
              <span className="eyebrow">РАУНД {roundSummary.roundNumber} ЗАВЕРШЁН</span>
              <h2>
                {roundSummary.status === "round_tied" ||
                roundSummary.winnerPlayerId === null
                  ? "Ничья в раунде"
                  : roundSummary.winnerPlayerId === roundSummary.myPlayerId
                    ? "Раунд за вами"
                    : "Раунд за соперником"}
              </h2>
              <p className="muted">
                {roundSummary.endReason === "move_timeout"
                  ? "Время хода истекло."
                  : roundSummary.endReason === "tie"
                    ? "Очки равны — раунд будет переигран."
                    : "Очки подсчитаны, начинается новый раунд."}
              </p>
              <div className="round-result">
                <div>
                  <span>Ты</span>
                  <b>{roundSummary.myScore}</b>
                </div>
                <i>:</i>
                <div>
                  <span>{roundSummary.opponentLogin}</span>
                  <b>{roundSummary.opponentScore}</b>
                </div>
              </div>
              <div className="modal-info success-info">
                ✓{" "}
                <span>
                  Счёт матча: Вы {roundSummary.myRoundsWon} —{" "}
                  {roundSummary.opponentRoundsWon} {roundSummary.opponentLogin} из{" "}
                  {roundSummary.pointsToWin}.
                </span>
              </div>
              <div className="round-summary-progress">
                <i />
              </div>
              <small className="round-summary-hint">
                Следующий раунд начнётся автоматически…
              </small>
            </section>
          </div>
        )}
        {modal && (
          <div
            className="modal-overlay"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setModal(null);
            }}
          >
            <section
              className={`modal-card ${modal === "toast" ? "rules-modal-card" : ""}`}
            >
              <button className="modal-x" onClick={() => setModal(null)}>
                ×
              </button>
              {modal === "create" && (
                <>
                  <h2>Создать игру</h2>
                  <div className="create-params-row">
                    <div className="create-param">
                      <label className="field-label">
                        Лимит времени на ход (сек)
                      </label>
                      <div className="duration-choice">
                        <button
                          className="stepper-button"
                          aria-label="Уменьшить лимит"
                          onClick={() =>
                            setDuration((value) => Math.max(5, value - 5))
                          }
                        >
                          −
                        </button>
                        <input
                          className="text-input"
                          type="number"
                          min={5}
                          max={120}
                          value={duration}
                          onChange={(e) => setDuration(Number(e.target.value))}
                        />
                        <button
                          className="stepper-button"
                          aria-label="Увеличить лимит"
                          onClick={() =>
                            setDuration((value) => Math.min(120, value + 5))
                          }
                        >
                          +
                        </button>
                        {/* Выбор готовых пресетов времени скрыт; поле ввода и +/− оставлены. */}
                        {/*
                        <div className="duration-presets">
                          {[15, 30, 60].map((n) => (
                            <button
                              key={n}
                              className={duration === n ? "selected" : ""}
                              onClick={() => setDuration(n)}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                        */}
                      </div>
                    </div>
                    <div className="create-param">
                      <label className="field-label">
                        Очков до победы (поинты)
                      </label>
                      <div className="target-points-control">
                        <button
                          className="stepper-button"
                          aria-label="Уменьшить очки до победы"
                          onClick={() =>
                            setTargetPoints((value) => Math.max(1, value - 1))
                          }
                        >
                          −
                        </button>
                        <input
                          className="text-input target-points-input"
                          type="number"
                          value={targetPoints}
                          aria-label="Очки до победы"
                          onChange={(e) => setTargetPoints(Number(e.target.value))}
                        />
                        <button
                          className="stepper-button"
                          aria-label="Увеличить очки до победы"
                          onClick={() =>
                            setTargetPoints((value) => Math.min(7, value + 1))
                          }
                        >
                          +
                        </button>
                        {/* Выбор готовых пресетов очков скрыт; ручной ввод и +/− оставлены. */}
                        {/*
                        <div className="target-presets">
                          {[3, 5, 7].map((n) => (
                            <button
                              key={n}
                              className={targetPoints === n ? "selected" : ""}
                              onClick={() => setTargetPoints(n)}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                        */}
                      </div>
                    </div>
                  </div>
                  <div className="modal-info">
                    ⓘ{" "}
                    <span>
                      Игра до {targetPoints}{" "}
                      {plural(targetPoints, "раунда", "раундов", "раундов")} ·{" "}
                      {duration} сек на ход. Комната появится в списке открытых
                      игр.
                    </span>
                  </div>
                  <button
                    className="button primary wide"
                    disabled={lobbyBusy}
                    onClick={() => void createGame()}
                  >
                    {lobbyBusy ? "Создаём…" : "Создать"}
                  </button>
                </>
              )}
              {modal === "invite" && (
                <>
                  <h2>Пригласить игрока</h2>
                  <label className="field-label invite-dialog-label">
                    Логин игрока
                  </label>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendInvite();
                    }}
                  >
                    <input
                      className="text-input"
                      placeholder="логин игрока"
                      value={invite}
                      onChange={(e) => {
                        setInvite(e.target.value);
                        setInviteFeedback("");
                      }}
                    />
                    <div className="invite-hint">
                      ⓘ　Игрок получит уведомление в лобби и сможет принять
                      приглашение. Если он пригласит вас в ответ — игра
                      начнётся сразу.
                    </div>
                    {invitedPlayer && (
                      <div className="invite-suggestion">
                        <span className="incoming-avatar blue">
                          {initials(invitedPlayer)}
                        </span>
                        <span>
                          <b>{invitedPlayer}</b>
                          <small>приглашение отправлено</small>
                        </span>
                      </div>
                    )}
                    {inviteFeedback && <div className="form-error">{inviteFeedback}</div>}
                    <div className="invite-actions">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setModal(null)}
                      >
                        Закрыть
                      </button>
                      <button className="button primary" disabled={!invite.trim()}>
                        Отправить приглашение
                      </button>
                    </div>
                  </form>
                </>
              )}
              {modal === "marriage" && gameState && (
                <>
                  <span className="modal-icon">♛</span>
                  <span className="eyebrow">ОБЪЯВЛЕНИЕ</span>
                  <h2>Объявить марьяж?</h2>
                  <p className="muted">
                    Выбери пару короля и дамы одной масти. Пара не выбирается
                    автоматически — нажми на нужную.
                  </p>
                  {marriagePairs.length === 0 ? (
                    <div className="modal-info">
                      ⓘ <span>В руке нет короля и дамы одной масти.</span>
                    </div>
                  ) : (
                    <div className="marriage-options">
                      {marriagePairs.map((pair) => {
                        const isChosen =
                          marriageChoice?.kingCardId === pair.king.cardId &&
                          marriageChoice?.queenCardId === pair.queen.cardId;
                        const isTrump = pair.king.suit === gameState.trumpSuit;
                        return (
                          <button
                            key={`${pair.king.cardId}-${pair.queen.cardId}`}
                            type="button"
                            className={`marriage-option ${isChosen ? "chosen" : ""}`}
                            onClick={() =>
                              setMarriageChoice({
                                kingCardId: pair.king.cardId,
                                queenCardId: pair.queen.cardId,
                              })
                            }
                            aria-pressed={isChosen}
                          >
                            <div
                              className={`playing-card ${suitClass(pair.king.suit)}`}
                            >
                              <b>K</b>
                              <span>{suitSymbol(pair.king.suit)}</span>
                            </div>
                            <em>+</em>
                            <div
                              className={`playing-card ${suitClass(pair.queen.suit)}`}
                            >
                              <b>Q</b>
                              <span>{suitSymbol(pair.queen.suit)}</span>
                            </div>
                            <span
                              className={`marriage-option-points ${isTrump ? "trump" : ""}`}
                            >
                              {SUIT_NAME[pair.king.suit] ?? ""} ·{" "}
                              {isTrump ? "40" : "20"} очков
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="modal-info">
                    {chosenMarriagePair ? (
                      <>
                        {suitSymbol(chosenMarriagePair.king.suit)}{" "}
                        <span>
                          {chosenMarriagePair.king.suit === gameState.trumpSuit
                            ? "Козырный марьяж принесёт 40 очков и сменит козырь после взятки."
                            : "Марьяж принесёт 20 очков после завершения взятки."}
                        </span>
                      </>
                    ) : (
                      <span>
                        Нажми на пару выше, чтобы выбрать её для объявления.
                      </span>
                    )}
                  </div>
                  <button
                    className="button primary wide"
                    disabled={!chosenMarriagePair || actionBusy}
                    onClick={() => {
                      if (!chosenMarriagePair) return;
                      const { king, queen } = chosenMarriagePair;
                      setModal(null);
                      setMarriageChoice(null);
                      void declareMarriage(king.cardId, queen.cardId);
                    }}
                  >
                    Объявить марьяж <span>→</span>
                  </button>
                  <button
                    className="text-action cancel-modal"
                    onClick={() => {
                      setModal(null);
                      setMarriageChoice(null);
                    }}
                  >
                    Не сейчас
                  </button>
                </>
              )}
              {modal === "toast" && (
                <>
                  <span className="eyebrow">ПРАВИЛА ИГРЫ</span>
                  <h2>Шнапс 66: ключевое</h2>
                  <div className="rules-sections">
                    <section>
                      <h4>Цель</h4>
                      <p>
                        Первым набрать <b>66 очков</b> во взятках. Матч идёт до
                        заданного в лобби числа побед в раундах.
                      </p>
                    </section>
                    <section>
                      <h4>Стоимость карт</h4>
                      <div className="rules-values" aria-label="Стоимость карт">
                        <span><b>A</b> 11</span>
                        <span><b>10</b> 10</span>
                        <span><b>K</b> 4</span>
                        <span><b>Q</b> 3</span>
                        <span><b>J</b> 2</span>
                        <span><b>9</b> 0</span>
                      </div>
                    </section>
                    <section>
                      <h4>Ход и взятка</h4>
                      <p>
                        Игроки по очереди кладут по одной карте. Отвечать можно
                        любой картой. Взятку берёт старшая карта ведущей масти
                        или козырь; если оба сыграли козырь — старший козырь.
                      </p>
                    </section>
                    <section>
                      <h4>Добор из колоды</h4>
                      <p>
                        После взятки победитель берёт карту первым, затем
                        проигравший. Когда колода пуста, карты не добираются —
                        играете тем, что осталось на руках.
                      </p>
                    </section>
                    <section>
                      <h4>Козырь и марьяж</h4>
                      <p>
                        Марьяж — король и дама одной масти на руках. Объявляется
                        в свой ход: обе карты кладутся на стол, соперник
                        отвечает. Бонус всегда получает объявивший: <b>20</b>{" "}
                        очков, за козырный марьяж — <b>40</b>. Масть марьяжа
                        становится новым козырем со следующей взятки. Марьяж
                        можно объявить и когда колода уже пуста; за один ход —
                        только один марьяж.
                      </p>
                    </section>
                    <section>
                      <h4>Шнапс</h4>
                      <p>
                        Объявляется после взятия взятки, если у вас уже{" "}
                        <b>66+</b> очков. Честный Шнапс приносит победу в раунде,
                        ложный — победу сопернику. Если соперник уже успел
                        сделать ход, опоздавший Шнапс не засчитывается.
                      </p>
                    </section>
                    <section>
                      <h4>Конец раунда</h4>
                      <p>
                        Раунд заканчивается после Шнапса или когда колода пуста
                        и карты разыграны — тогда побеждает игрок с большим
                        числом очков.
                      </p>
                    </section>
                  </div>
                  <button
                    className="button primary wide"
                    onClick={() => setModal(null)}
                  >
                    Понятно
                  </button>
                </>
              )}
            </section>
          </div>
        )}
        {notice && (
          <div className="toast">
            <span>✓</span>
            {notice}
          </div>
        )}
      </div>
    </>
  );
}

export default App;
