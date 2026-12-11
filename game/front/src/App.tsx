import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Brand } from "./components/Brand";
import { Header } from "./components/Header";
import { MatchEndScreen } from "./components/MatchEndScreen";
import { ProfilePage } from "./components/ProfilePage";
import {
  api,
  ApiError,
  setAccessToken,
  setUnauthorizedHandler,
  type AvailableGame,
  type Card,
  type GameState,
  type IncomingInvitation,
  type LobbyGame,
  type Player,
} from "./api";
import { clearSession, loadSession, saveSession, type Session } from "./session";

type Page = "auth" | "lobby" | "waiting" | "game" | "profile";
type Modal = "create" | "invite" | "marriage" | "round" | "toast" | null;
type Suit = "♠" | "♥" | "♦" | "♣";
type GameMode = "waiting" | "game";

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
    ? error.message
    : "Не удалось связаться с сервером. Проверьте, что бекенд запущен.";

const LOBBY_POLL_MS = 2500;
const WAITING_POLL_MS = 1500;
const GAME_POLL_MS = 1200;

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
  const [selected, setSelected] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [gameError, setGameError] = useState("");
  const [roundResult, setRoundResult] = useState<GameState | null>(null);

  const [invite, setInvite] = useState("");
  const [inviteFeedback, setInviteFeedback] = useState("");
  const [invitedPlayer, setInvitedPlayer] = useState("");
  const [notice, setNotice] = useState("");

  const login = session?.login ?? "";

  /* ------------------------------ утилиты ------------------------------ */

  const notify = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(""), 2800);
  }, []);

  const endSession = useCallback(() => {
    clearSession();
    setAccessToken(null);
    setSession(null);
    setPage("auth");
    setModal(null);
    setGameId(null);
    setGameState(null);
    setRoundResult(null);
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
      setOnlineCount(online.players.length);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401) {
        // лобби не должно засорять экран ошибками сети при поллинге
      }
    }
  }, []);

  useEffect(() => {
    if (page !== "lobby") return;
    void loadLobby();
    const timer = window.setInterval(() => void loadLobby(), LOBBY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [page, loadLobby]);

  /* ------------------------------ игра: поллинг ------------------------------ */

  const openGame = useCallback(
    (id: number, state: GameState | null) => {
      setGameId(id);
      setModal(null);
      setRoundResult(null);
      setSelected(null);
      setGameError("");
      if (state) setGameState(state);
      setGameMode(state && state.status !== "waiting_for_opponent" ? "game" : "waiting");
      setPage(state && state.status !== "waiting_for_opponent" ? "game" : "waiting");
    },
    [],
  );

  const pollGame = useCallback(async () => {
    if (gameId === null) return;
    try {
      const state = await api.gameState(gameId);
      setGameState(state);
      setGameError("");

      if (state.status === "waiting_for_opponent") {
        setGameMode("waiting");
        setPage("waiting");
        return;
      }

      if (state.status === "round_finished" || state.status === "game_finished") {
        setRoundResult((previous) =>
          previous?.roundId === state.roundId &&
          previous?.status === state.status &&
          state.status === "game_finished"
            ? previous
            : state,
        );
      } else {
        setRoundResult(null);
      }

      setGameMode("game");
      setPage("game");
      setSelected((current) =>
        current !== null && state.myCards.some((card) => card.cardId === current)
          ? current
          : null,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (err instanceof ApiError && err.status === 403) {
        notify("Вы больше не участник этой игры");
        setPage("lobby");
        setGameId(null);
        return;
      }
      setGameError(errorText(err));
    }
  }, [gameId, notify]);

  useEffect(() => {
    if (gameId === null) return;
    if (page !== "waiting" && page !== "game") return;
    void pollGame();
    const interval = page === "waiting" ? WAITING_POLL_MS : GAME_POLL_MS;
    const timer = window.setInterval(() => void pollGame(), interval);
    return () => window.clearInterval(timer);
  }, [gameId, page, pollGame]);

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

  const runGameAction = async (action: () => Promise<unknown>, success?: string) => {
    if (actionBusy) return;
    setActionBusy(true);
    setGameError("");
    try {
      await action();
      if (success) notify(success);
      setSelected(null);
      await pollGame();
    } catch (err) {
      setGameError(errorText(err));
    } finally {
      setActionBusy(false);
    }
  };

  const playCard = (cardId: number) =>
    runGameAction(() => api.playCard(cardId), "Карта сыграна");

  const doSchnaps = () => {
    if (gameId === null) return;
    void runGameAction(() => api.declareSchnapsen(gameId), "Шнапс объявлен");
  };

  const declareMarriage = (kingCardId: number, queenCardId: number) =>
    runGameAction(
      () => api.declareMarriage(kingCardId, queenCardId),
      "Марьяж объявлен",
    );

  const startNextRound = () => {
    if (gameId === null) return;
    void runGameAction(() => api.nextRound(gameId), "Новый раунд");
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
    setGameId(null);
    setGameState(null);
    setRoundResult(null);
    setPage("lobby");
  };

  const rematch = async () => {
    if (gameId === null) return;
    try {
      await api.leaveGame(gameId);
    } catch {
      // выйти из завершённой игры мог не получиться — не блокируем реванш
    }
    setGameId(null);
    setGameState(null);
    setRoundResult(null);
    await createGame();
  };

  /* ------------------------------ приглашения ------------------------------ */

  const sendInvite = async () => {
    const target = invite.trim();
    if (!target) return;
    try {
      const result = await api.sendInvitation(target);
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

  const marriagePair = useMemo(() => {
    if (!gameState) return null;
    for (const king of gameState.myCards.filter((card) => card.rank === "K")) {
      const queen = gameState.myCards.find(
        (card) => card.rank === "Q" && card.suit === king.suit,
      );
      if (queen) return { king, queen };
    }
    return null;
  }, [gameState]);

  const matchFinished =
    gameState?.status === "game_finished" && gameState.winnerPlayerId !== null;
  const myVictory = Boolean(
    matchFinished && gameState && gameState.winnerPlayerId === gameState.myPlayerId,
  );

  const secondsLeft = (() => {
    if (!gameState || gameState.status !== "in_progress") return 0;
    const base = gameState.remainingSeconds ?? 0;
    const startedAt = gameState.moveStartedAt ? Date.parse(gameState.moveStartedAt) : null;
    if (!startedAt || !gameState.isMyTurn) return base;
    const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    return Math.max(0, base - elapsed);
  })();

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
            <span className="story-foot">
              ДЕЙСТВУЙ С УМОМ. ПОБЕЖДАЙ СТИЛЬНО.
            </span>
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
              <div className="auth-note">
                <span>✦</span> Игровая логика и карты хранятся на сервере
                Schnapsen 66
              </div>
            </div>
            <div className="auth-bottom">
              Продолжая, ты соглашаешься играть честно и с удовольствием.
            </div>
          </section>
        </main>
      </>
    );

  const sortedIncoming = incoming;
  const openRooms = availableGames;
  const myActiveGame = lobbyGames.find(
    (game) => game.status === "in_progress" || game.status === "round_finished",
  );
  const myOpenGame = lobbyGames.find((game) => game.status === "waiting_for_opponent");
  const recentGames = lobbyGames.filter(
    (game) => game.status === "game_finished",
  );

  return (
    <>
      <div className="app-shell">
        {page !== "waiting" && page !== "game" && (
          <Header
            login={login}
            onExit={() => void logout()}
            onHome={() => setPage("lobby")}
            onProfile={() => setPage("profile")}
          />
        )}
        {page === "profile" && (
          <ProfilePage
            login={login}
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
              <section className="panel lobby-rules">
                <h3>Правила игры</h3>
                <p>Цель — первым набрать 66 очков во взятках.</p>
                <p>
                  Туз — 11, 10 — 10, король — 4, дама — 3, валет — 2, 9 — 0.
                </p>
                <p>Взятку берёт старшая карта ведущей масти или козырь.</p>
                <p>Марьяж K+Q: 20 очков, козырный — 40 и меняет козырь.</p>
                <p>Набрал 66 после взятки — объяви «Шнапс!»</p>
                <p>Онлайн игроков: {onlineCount ?? "…"}</p>
                {myActiveGame && (
                  <p>
                    <button
                      className="text-action"
                      onClick={() => void resumeGame(myActiveGame)}
                    >
                      Продолжить игру #{myActiveGame.gameId} →
                    </button>
                  </p>
                )}
                {recentGames.length > 0 && (
                  <p>
                    Последняя игра: #
                    {recentGames[0].gameId} ·{" "}
                    {recentGames[0].myRoundsWon} / {recentGames[0].pointsToWin}{" "}
                    {plural(
                      recentGames[0].pointsToWin,
                      "раунд",
                      "раунда",
                      "раундов",
                    )}
                  </p>
                )}
              </section>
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
                    void navigator.clipboard?.writeText(
                      `${window.location.origin}/?game=${gameId ?? ""}`,
                    );
                    notify("Ссылка скопирована");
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
                <span>
                  <b>{opponent?.login ?? "Соперник"}</b>
                  <small>
                    {gameState.status === "in_progress"
                      ? gameState.isMyTurn
                        ? "соперник ждёт"
                        : "думает..."
                      : "раунд завершён"}
                  </small>
                </span>
              </div>
              <div className="opponent-deck">
                {Array.from({ length: Math.min(6, opponent?.cardsCount ?? 0) }, (_, i) => (
                  <div className="card-back" key={i}>
                    <b>66</b>
                    <small>ШНОПС</small>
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
                  <div className="deck-stack">
                    <div className="deck-back">
                      <span>{gameState.roundNumber ?? 1}</span>
                    </div>
                    <span>
                      <b>Раунд</b>
                      <small>из {gameState.pointsToWin}</small>
                    </span>
                  </div>
                </section>
                <section className="panel round-score">
                  <h3>Очки в раунде</h3>
                  <div className="score-line">
                    <span>Ты · до 66</span>
                    <b>{gameState.myScore}</b>
                  </div>
                  <div className="score-line">
                    <span>{opponent?.login ?? "Соперник"} · до 66</span>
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
                </section>
              </aside>
              <section className="felt-table">
                <div className="table-top">
                  <span className="turn-dot" />
                  {gameState.status === "in_progress"
                    ? `Взятка #${gameState.currentTrick?.trickId ?? "-"} · ${
                        gameState.isMyTurn ? "Ваш ход" : "Ход соперника"
                      }`
                    : "Взятка завершена"}
                </div>
                <div className="opponent-hand" />
                <div className="trick-area">
                  <div className="trick-card">
                    {gameState.currentTrick?.cards[0] ? (
                      <div
                        className={`playing-card played-card ${suitClass(
                          gameState.currentTrick.cards[0].suit,
                        )}`}
                      >
                        <b>{gameState.currentTrick.cards[0].rank}</b>
                        <span>{suitSymbol(gameState.currentTrick.cards[0].suit)}</span>
                        <small>
                          {gameState.currentTrick.cards[0].rank}
                          {suitSymbol(gameState.currentTrick.cards[0].suit)}
                        </small>
                      </div>
                    ) : (
                      <div className="playing-card played-card muted-card">
                        <span>Стол</span>
                        <small>пусто</small>
                      </div>
                    )}
                  </div>
                  <span className="versus">VS</span>
                  <div className="trick-card">
                    {gameState.currentTrick?.cards[1] ? (
                      <div
                        className={`playing-card played-card ${suitClass(
                          gameState.currentTrick.cards[1].suit,
                        )}`}
                      >
                        <b>{gameState.currentTrick.cards[1].rank}</b>
                        <span>{suitSymbol(gameState.currentTrick.cards[1].suit)}</span>
                        <small>
                          {gameState.currentTrick.cards[1].rank}
                          {suitSymbol(gameState.currentTrick.cards[1].suit)}
                        </small>
                      </div>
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
                <div className="table-bottom">
                  <span>
                    Козырь: {SUIT_NAME[gameState.trumpSuit ?? ""] ?? "—"} ·{" "}
                    {gameState.status === "in_progress" ? "Раунд идёт" : "Раунд завершён"}
                  </span>
                </div>
              </section>
            </div>
            <section className="hand-area">
              <div className="hand-head">
                <div className="current-player">
                  {gameState.isMyTurn && (
                    <span className="turn-timer">{secondsLeft}</span>
                  )}
                  <span>
                    <b>{login} (вы)</b>
                    <strong>{gameState.myScore}</strong>
                    {gameState.isMyTurn && <small>сек осталось</small>}
                  </span>
                </div>
              </div>
              <div className="hand-cards">
                {gameState.myCards.map((card: Card) => (
                  <button
                    key={card.cardId}
                    className={`playing-card hand-card ${suitClass(card.suit)} ${
                      selected === card.cardId ? "chosen" : ""
                    }`}
                    onClick={() =>
                      setSelected(selected === card.cardId ? null : card.cardId)
                    }
                    disabled={!gameState.isMyTurn || actionBusy}
                    aria-label={`${card.rank} ${suitSymbol(card.suit)}`}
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
                  disabled={selected === null || !gameState.isMyTurn || actionBusy}
                  onClick={() => selected !== null && void playCard(selected)}
                >
                  Сыграть карту <span>→</span>
                </button>
                <button
                  className="button schnaps-button"
                  disabled={actionBusy}
                  onClick={doSchnaps}
                >
                  Объявить «Шнапс»
                </button>
                <button
                  className="button marriage-action"
                  disabled={!marriagePair || actionBusy}
                  onClick={() => setModal("marriage")}
                >
                  Марьяж
                </button>
                <button
                  className="button game-exit-button"
                  onClick={() => void leaveGame()}
                  aria-label="Выйти из игры"
                  title="Выйти из игры"
                >
                  ↪
                </button>
              </div>
            </section>
            {gameError && <div className="toast">⚠ {gameError}</div>}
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
              setGameId(null);
              setGameState(null);
              setRoundResult(null);
              setPage("lobby");
            }}
            onRematch={() => void rematch()}
          />
        )}
        {roundResult && roundResult.status === "round_finished" && !matchFinished && (
          <div className="modal-overlay">
            <section className="modal-card">
              <span className="modal-icon gold-icon">66</span>
              <span className="eyebrow">РАУНД ЗАВЕРШЁН</span>
              <h2>
                {roundResult.roundWinnerPlayerId === roundResult.myPlayerId
                  ? "Раунд за вами"
                  : roundResult.roundWinnerPlayerId === null
                    ? "Ничья в раунде"
                    : "Раунд за соперником"}
              </h2>
              <p className="muted">
                {roundResult.endReason === "move_timeout"
                  ? "Время хода истекло."
                  : roundResult.endReason === "technical_win"
                    ? "Соперник покинул игру."
                    : "Очки подсчитаны, готовьтесь к следующему раунду."}
              </p>
              <div className="round-result">
                <div>
                  <span>Ты</span>
                  <b>{roundResult.myScore}</b>
                </div>
                <i>:</i>
                <div>
                  <span>{opponent?.login ?? "Соперник"}</span>
                  <b>{opponent?.roundScore ?? 0}</b>
                </div>
              </div>
              <div className="modal-info success-info">
                ✓{" "}
                <span>
                  Счёт матча: Вы {me?.roundsWon ?? 0} — {opponent?.roundsWon ?? 0}{" "}
                  {opponent?.login ?? "Соперник"} из {roundResult.pointsToWin}.
                </span>
              </div>
              <button
                className="button primary wide"
                disabled={actionBusy}
                onClick={startNextRound}
              >
                Следующий раунд <span>→</span>
              </button>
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
            <section className="modal-card">
              <button className="modal-x" onClick={() => setModal(null)}>
                ×
              </button>
              {modal === "create" && (
                <>
                  <h2>Создать игру</h2>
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
                  </div>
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
                    <output>{targetPoints}</output>
                    <button
                      className="stepper-button"
                      aria-label="Увеличить очки до победы"
                      onClick={() =>
                        setTargetPoints((value) => Math.min(7, value + 1))
                      }
                    >
                      +
                    </button>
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
              {modal === "marriage" && marriagePair && (
                <>
                  <span className="modal-icon">♛</span>
                  <span className="eyebrow">ОБЪЯВЛЕНИЕ</span>
                  <h2>Объявить марьяж?</h2>
                  <p className="muted">
                    У тебя есть король и дама одной масти. Выбери пару для
                    объявления.
                  </p>
                  <div className="marriage-pair">
                    <div className={`playing-card ${suitClass(marriagePair.king.suit)}`}>
                      <b>K</b>
                      <span>{suitSymbol(marriagePair.king.suit)}</span>
                    </div>
                    <span>+</span>
                    <div className={`playing-card ${suitClass(marriagePair.queen.suit)}`}>
                      <b>Q</b>
                      <span>{suitSymbol(marriagePair.queen.suit)}</span>
                    </div>
                  </div>
                  <div className="modal-info">
                    {suitSymbol(marriagePair.king.suit)}{" "}
                    <span>
                      {marriagePair.king.suit === gameState?.trumpSuit
                        ? "Козырный марьяж принесёт 40 очков и сменит козырь после взятки."
                        : "Марьяж принесёт 20 очков после завершения взятки."}
                    </span>
                  </div>
                  <button
                    className="button primary wide"
                    disabled={actionBusy}
                    onClick={() => {
                      setModal(null);
                      void declareMarriage(
                        marriagePair.king.cardId,
                        marriagePair.queen.cardId,
                      );
                    }}
                  >
                    Объявить марьяж <span>→</span>
                  </button>
                  <button
                    className="text-action cancel-modal"
                    onClick={() => setModal(null)}
                  >
                    Не сейчас
                  </button>
                </>
              )}
              {modal === "toast" && (
                <>
                  <span className="modal-icon">♧</span>
                  <span className="eyebrow">ПРАВИЛА ЗА МИНУТУ</span>
                  <h2>Как играть в Шнапс</h2>
                  <div className="rules-list">
                    <p>
                      <b>01</b>
                      <span>
                        Собирай взятки: туз — 11, десятка — 10, король — 4, дама
                        — 3, валет — 2.
                      </span>
                    </p>
                    <p>
                      <b>02</b>
                      <span>
                        Король + дама одной масти дают 20 очков, а в козыре —
                        40.
                      </span>
                    </p>
                    <p>
                      <b>03</b>
                      <span>
                        После взятки с 66+ очками объяви «Шнапс», чтобы
                        закончить раунд.
                      </span>
                    </p>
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
