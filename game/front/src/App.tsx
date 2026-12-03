import { useState } from "react";
import { Brand } from "./components/Brand";
import { Header } from "./components/Header";
import { MatchEndScreen } from "./components/MatchEndScreen";
import { ProfilePage } from "./components/ProfilePage";

type Page = "auth" | "lobby" | "waiting" | "game" | "profile";
type DemoScreen =
  | Page
  | "create"
  | "invite"
  | "invite-success"
  | "marriage"
  | "round"
  | "victory"
  | "defeat";
type MatchResult = "victory" | "defeat" | null;
type Modal =
  | "create"
  | "invite"
  | "invite-success"
  | "marriage"
  | "round"
  | "victory"
  | "match"
  | "toast"
  | null;
type Suit = "♠" | "♥" | "♦" | "♣";
type PlayingCard = { rank: string; suit: Suit; points: number };

const initialHand: PlayingCard[] = [
  { rank: "A", suit: "♥", points: 11 },
  { rank: "K", suit: "♠", points: 4 },
  { rank: "Q", suit: "♠", points: 3 },
  { rank: "10", suit: "♦", points: 10 },
  { rank: "J", suit: "♣", points: 2 },
  { rank: "9", suit: "♥", points: 0 },
];
const suitClass = (suit: Suit) => (suit === "♥" || suit === "♦" ? "red" : "");

function App() {
  const initialScreen = (() => {
    if (!import.meta.env.DEV) return null;
    const id = new URLSearchParams(window.location.search).get(
      "screen",
    ) as DemoScreen | null;
    return [
      "auth",
      "lobby",
      "waiting",
      "game",
      "profile",
      "create",
      "invite",
      "invite-success",
      "marriage",
      "round",
      "victory",
      "defeat",
      "profile",
    ].includes(id ?? "")
      ? id
      : null;
  })();
  const [page, setPage] = useState<Page>(() =>
    initialScreen &&
    ["auth", "lobby", "waiting", "game", "profile"].includes(initialScreen)
      ? (initialScreen as Page)
      : sessionStorage.getItem("schnaps-demo-user")
        ? "lobby"
        : "auth",
  );
  const [modal, setModal] = useState<Modal>(() =>
    initialScreen &&
    [
      "create",
      "invite",
      "invite-success",
      "marriage",
      "round",
      "victory",
      "defeat",
    ].includes(initialScreen)
      ? (initialScreen as Modal)
      : null,
  );
  const [showDemoTools, setShowDemoTools] = useState(Boolean(initialScreen));
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [targetPoints, setTargetPoints] = useState(7);
  const [duration, setDuration] = useState(30);
  const [matchResult, setMatchResult] = useState<MatchResult>(() =>
    initialScreen === "victory" || initialScreen === "defeat"
      ? initialScreen
      : null,
  );
  const [hand, setHand] = useState(initialHand);
  const [selected, setSelected] = useState<number | null>(null);
  const [trickCount, setTrickCount] = useState(8);
  const [isMyTurn, setIsMyTurn] = useState(true);
  const [invite, setInvite] = useState("");
  const [notice, setNotice] = useState("");
  const [invitedPlayer, setInvitedPlayer] = useState("Anna_L");

  const enter = () => {
    sessionStorage.setItem("schnaps-demo-user", "1");
    setError("");
    setPage("lobby");
  };
  const logout = () => {
    sessionStorage.removeItem("schnaps-demo-user");
    setPage("auth");
    setModal(null);
    window.history.replaceState({}, "", window.location.pathname);
  };
  const notify = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(""), 2800);
  };
  const openGame = () => {
    setModal(null);
    setPage("game");
  };
  const playCard = (idx: number) => {
    setSelected(idx);
    setHand((current) => current.filter((_, i) => i !== idx));
    setTrickCount((n) => n + 1);
    setIsMyTurn(false);
    setSelected(null);
    notify("Карта сыграна. Ход соперника");
  };
  const doSchnaps = () => {
    setModal("round");
  };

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
                  if (!username.trim()) {
                    setError("Введи имя игрока для демо-входа");
                    return;
                  }
                  enter();
                }}
              >
                <label className="field-label">Имя игрока</label>
                <input
                  className="text-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Например, card_master"
                />
                <label className="field-label">Пароль</label>
                <div className="password-field">
                  <input
                    className="text-input"
                    type={showPassword ? "text" : "password"}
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
                <button className="button primary wide" type="submit">
                  {authMode === "login" ? "Войти в игру" : "Создать аккаунт"}{" "}
                  <span>→</span>
                </button>
              </form>
              <div className="auth-note">
                <span>✦</span> Демоверсия: серверная авторизация пока не
                подключена
              </div>
            </div>
            <div className="auth-bottom">
              Продолжая, ты соглашаешься играть честно и с удовольствием.
            </div>
          </section>
        </main>
        {__SHOW_DEMO_TOOLS__ && (
          <DemoPanel
            page={page}
            modal={modal}
            setPage={setPage}
            setModal={setModal}
            setMatchResult={setMatchResult}
            visible={showDemoTools}
            setVisible={setShowDemoTools}
          />
        )}
      </>
    );

  return (
    <>
      <div className="app-shell">
        {page !== "waiting" && page !== "game" && (
          <Header
            onExit={logout}
            onHome={() => setPage("lobby")}
            onProfile={() => setPage("profile")}
          />
        )}
        {page === "profile" && (
          <ProfilePage
            onBack={() => setPage("lobby")}
            onLogout={logout}
            onLogoutAll={logout}
          />
        )}
        {page === "lobby" && (
          <main className="lobby-layout">
            <section className="lobby-main">
              <section className="panel invite-panel">
                <label htmlFor="invite-id">Пригласить игрока по ID</label>
                <form
                  className="invite-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (invite.trim()) {
                      notify(`Приглашение отправлено игроку ${invite}`);
                      setInvite("");
                    }
                  }}
                >
                  <input
                    id="invite-id"
                    className="text-input"
                    placeholder="user_12345"
                    value={invite}
                    onChange={(e) => setInvite(e.target.value)}
                  />
                  <button className="button primary">Отправить</button>
                </form>
              </section>
              <section className="panel incoming-panel">
                <h3>Входящие приглашения · 2</h3>
                {[
                  {
                    initials: "AL",
                    name: "Anna_L",
                    params: "30 сек · до 7",
                    color: "blue",
                  },
                  {
                    initials: "JO",
                    name: "Sepp_J",
                    params: "15 сек · до 5",
                    color: "purple",
                  },
                ].map((player) => (
                  <div className="incoming-row" key={player.name}>
                    <span className={`incoming-avatar ${player.color}`}>
                      {player.initials}
                    </span>
                    <span className="incoming-details">
                      <b>{player.name} приглашает вас</b>
                      <small>{player.params}</small>
                    </span>
                    <button
                      className="button accept"
                      onClick={() => setPage("waiting")}
                    >
                      Принять
                    </button>
                    <button
                      className="button decline"
                      onClick={() => notify("Приглашение отклонено")}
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
                  {[
                    {
                      id: "#4821",
                      timer: "30 сек",
                      points: "7",
                      players: "1/2",
                      open: true,
                    },
                    {
                      id: "#4820",
                      timer: "15 сек",
                      points: "5",
                      players: "1/2",
                      open: true,
                    },
                    {
                      id: "#4819",
                      timer: "60 сек",
                      points: "11",
                      players: "2/2",
                      open: false,
                    },
                  ].map((game) => (
                    <div
                      className={`game-table-row ${game.open ? "" : "closed"}`}
                      key={game.id}
                    >
                      <b className="game-id">{game.id}</b>
                      <span>◴ {game.timer}</span>
                      <span>♟ {game.points}</span>
                      <span>{game.players}</span>
                      <span
                        className={`table-status ${game.open ? "available" : ""}`}
                      >
                        {game.open ? "открыта" : "идёт игра"}
                      </span>
                      <button
                        className="button join"
                        disabled={!game.open}
                        onClick={() => setPage("waiting")}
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
                <span>◉ Лимит: {duration} сек</span>
                <span>♟ До победы: {targetPoints}</span>
              </div>
              <div className="waiting-players">
                <div className="waiting-player ready-player">
                  <span className="avatar large">МК</span>
                  <span>
                    <b>Max_Krams (вы)</b>
                    <small>user_8841</small>
                  </span>
                  <span className="ready-label">ГОТОВ</span>
                </div>
                <div className="waiting-player empty-player">
                  <span className="avatar large">♙</span>
                  <span>
                    <b>Ожидание...</b>
                    <small>Слот свободен — отправь ID другу</small>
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
                <code>schnaps.club/g/4821</code>
                <button
                  onClick={() => {
                    void navigator.clipboard?.writeText(
                      "https://schnaps.club/g/4821",
                    );
                    notify("Ссылка скопирована");
                  }}
                >
                  Копировать
                </button>
              </div>
              <button
                className="button secondary wide leave-action"
                onClick={() => setPage("lobby")}
              >
                Выйти из игры
              </button>
            </section>
          </main>
        )}
        {page === "game" && (
          <main className="game-page">
            <section className="game-opponent-bar">
              <div className="opponent-mini">
                <span className="opponent-avatar">AL</span>
                <span>
                  <b>Anna_L</b>
                  <small>соперник · думает...</small>
                </span>
              </div>
              <div className="opponent-deck">
                {Array.from({ length: 5 }, (_, i) => (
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
                    <span>Вы 4</span>
                    <i>:</i>
                    <span>3 Anna_L</span>
                  </b>
                </div>
              </div>
            </section>
            <div className="table-layout">
              <aside className="game-side">
                <section className="panel opponent-card">
                  <div className="opponent-avatar">AL</div>
                  <span>
                    <b>Anna_L</b>
                    <small>
                      <i /> Ход соперника
                    </small>
                  </span>
                  <span className="opponent-points">
                    34 <small>очков</small>
                  </span>
                </section>
                <section className="panel trump-panel">
                  <span className="eyebrow">КОЗЫРЬ</span>
                  <div className="trump-suit red">♥</div>
                  <div className="deck-stack">
                    <div className="deck-back">
                      <span>66</span>
                    </div>
                    <span>
                      <b>Колода</b>
                      <small>карт</small>
                    </span>
                  </div>
                </section>
                <section className="panel round-score">
                  <h3>Очки в раунде</h3>
                  <div className="score-line">
                    <span>Ты · до 66</span>
                    <b>41</b>
                  </div>
                  <div className="score-line">
                    <span>Anna_L · до 66</span>
                    <b>34</b>
                  </div>
                  <div className="score-progress">
                    <i />
                  </div>
                  <small>До Шнапса тебе 25 очков</small>
                </section>
              </aside>
              <section className="felt-table">
                <div className="table-top">
                  <span className="turn-dot" />
                  Взятка #{trickCount} · Нужно побить 10 или дать масть
                </div>
                <div className="opponent-hand" />
                <div className="trick-area">
                  <div className="trick-card">
                    <div className="playing-card played-card">
                      <b>10</b>
                      <span className="red">♦</span>
                      <small>10♦</small>
                    </div>
                  </div>
                  <span className="versus">VS</span>
                  <div className="trick-card">
                    <div className="playing-card played-card muted-card">
                      <span>Ваш слот</span>
                      <small>Ваш ход!</small>
                    </div>
                  </div>
                </div>
                <div className="table-bottom">
                  <span>Закрытая? Марьяж невозможен</span>
                </div>
              </section>
            </div>
            <section className="hand-area">
              <div className="hand-head">
                <div className="current-player">
                  {isMyTurn && <span className="turn-timer">12</span>}
                  <span>
                    <b>Max_Krams (вы)</b>
                    <strong>41</strong>
                    {isMyTurn && <small>сек осталось</small>}
                  </span>
                </div>
              </div>
              <div className="hand-cards">
                {hand.map((card, i) => (
                  <button
                    key={`${card.rank}${card.suit}`}
                    className={`playing-card hand-card ${suitClass(card.suit)} ${selected === i ? "chosen" : ""}`}
                    onClick={() => setSelected(selected === i ? null : i)}
                    aria-label={`${card.rank} ${card.suit}`}
                  >
                    <b>{card.rank}</b>
                    <span>{card.suit}</span>
                    <small>
                      {card.rank}
                      {card.suit}
                    </small>
                  </button>
                ))}
              </div>
              <div className="game-actions">
                <button
                  className="button primary"
                  disabled={selected === null}
                  onClick={() => selected !== null && playCard(selected)}
                >
                  Сыграть карту <span>→</span>
                </button>
                <button className="button schnaps-button" onClick={doSchnaps}>
                  Объявить «Шнапс»
                </button>
                <button
                  className="button marriage-action"
                  onClick={() => setModal("marriage")}
                >
                  Марьяж
                </button>
                <button
                  className="button game-exit-button"
                  onClick={() => setPage("lobby")}
                  aria-label="Выйти из игры"
                  title="Выйти из игры"
                >
                  ↪
                </button>
              </div>
            </section>
          </main>
        )}
        {matchResult && (
          <MatchEndScreen
            result={matchResult}
            onLobby={() => {
              setMatchResult(null);
              setPage("lobby");
            }}
            onRematch={() => {
              setMatchResult(null);
              setPage("waiting");
            }}
          />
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
                        setTargetPoints((value) => Math.min(11, value + 1))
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
                      Игра до {targetPoints} поинтов ·{" "}
                      {targetPoints === 3
                        ? "10"
                        : targetPoints === 5
                          ? "15"
                          : targetPoints === 7
                            ? "20"
                            : "30"}{" "}
                      минут. Блиц — 15 сек на ход.
                    </span>
                  </div>
                  <button
                    className="button primary wide"
                    onClick={() => {
                      setModal(null);
                      setPage("waiting");
                    }}
                  >
                    Создать
                  </button>
                </>
              )}
              {modal === "invite" && (
                <>
                  <h2>Пригласить игрока</h2>
                  <label className="field-label invite-dialog-label">
                    Уникальный ID игрока
                  </label>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setInvitedPlayer(invite || "Anna_L");
                      setModal("invite-success");
                      setInvite("");
                    }}
                  >
                    <input
                      className="text-input"
                      placeholder="user_12345"
                      value={invite}
                      onChange={(e) => setInvite(e.target.value)}
                    />
                    <div className="invite-hint">
                      ⓘ　Игрок получит уведомление и сможет принять приглашение
                    </div>
                    <div className="invite-suggestion">
                      <span className="incoming-avatar blue">AL</span>
                      <span>
                        <b>Anna_L найден</b>
                        <small>онлайн · 12 побед</small>
                      </span>
                    </div>
                    <div className="invite-actions">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setModal(null)}
                      >
                        Отмена
                      </button>
                      <button className="button primary">
                        Отправить приглашение
                      </button>
                    </div>
                  </form>
                </>
              )}
              {modal === "invite-success" && (
                <div className="invite-success-content">
                  <div className="invite-success-avatars">
                    <span className="avatar large">МК</span>
                    <b>♡</b>
                    <span className="incoming-avatar blue">AL</span>
                  </div>
                  <h2>Это мэтч! Вы пригласили друг друга</h2>
                  <p>Max_Krams · {invitedPlayer} · создаём комнату #4822...</p>
                  <div className="success-progress">
                    <i />
                  </div>
                  <small>Переход в комнату ожидания через 2 сек...</small>
                  <div className="invite-result-toast">
                    <b>✓　Взаимное приглашение!</b>
                    <small>Переход в лобби... игрок уже добавлен</small>
                  </div>
                </div>
              )}
              {modal === "marriage" && (
                <>
                  <span className="modal-icon">♛</span>
                  <span className="eyebrow">ОБЪЯВЛЕНИЕ</span>
                  <h2>Объявить марьяж?</h2>
                  <p className="muted">
                    У тебя есть король и дама одной масти. Выбери пару для
                    объявления.
                  </p>
                  <div className="marriage-pair">
                    <div className="playing-card red">
                      <b>K</b>
                      <span>♥</span>
                    </div>
                    <span>+</span>
                    <div className="playing-card red">
                      <b>Q</b>
                      <span>♥</span>
                    </div>
                  </div>
                  <div className="modal-info">
                    ♥{" "}
                    <span>
                      Козырный марьяж принесёт 40 очков и сменит козырь после
                      взятки.
                    </span>
                  </div>
                  <button
                    className="button primary wide"
                    onClick={() => {
                      setModal(null);
                      notify("Марьяж объявлен: +40 очков");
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
              {modal === "round" && (
                <>
                  <span className="modal-icon gold-icon">66</span>
                  <span className="eyebrow">РАУНД ЗАВЕРШЁН</span>
                  <h2>Шнапс! Ты набрал 66</h2>
                  <p className="muted">
                    Объявление подтверждено — очки подсчитаны.
                  </p>
                  <div className="round-result">
                    <div>
                      <span>Ты</span>
                      <b>66</b>
                    </div>
                    <i>:</i>
                    <div>
                      <span>Anna_L</span>
                      <b>34</b>
                    </div>
                  </div>
                  <div className="modal-info success-info">
                    ✓ <span>Ты получаешь 1 поинт за честный Шнапс.</span>
                  </div>
                  <button
                    className="button primary wide"
                    onClick={() => {
                      setModal(null);
                      setMatchResult("victory");
                    }}
                  >
                    Продолжить <span>→</span>
                  </button>
                </>
              )}
              {modal === "victory" && (
                <MatchEndScreen
                  result="victory"
                  onLobby={() => {
                    setModal(null);
                    setPage("lobby");
                  }}
                  onRematch={() => {
                    setModal(null);
                    setPage("waiting");
                  }}
                />
              )}
              {modal === "match" && (
                <>
                  <span className="modal-icon">⌕</span>
                  <span className="eyebrow">БЫСТРАЯ ИГРА</span>
                  <h2>Ищем соперника</h2>
                  <p className="muted">
                    Подбираем игрока твоего уровня. Это займёт всего пару
                    секунд.
                  </p>
                  <div className="match-search">
                    <i />
                    <span>Поиск игрока…</span>
                  </div>
                  <button
                    className="button secondary wide"
                    onClick={() => setModal(null)}
                  >
                    Отменить поиск
                  </button>
                  <button
                    className="text-action modal-submit"
                    onClick={openGame}
                  >
                    Открыть демо-стол →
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
      {__SHOW_DEMO_TOOLS__ && (
        <DemoPanel
          page={page}
          modal={modal}
          setPage={setPage}
          setModal={setModal}
          setMatchResult={setMatchResult}
          visible={showDemoTools}
          setVisible={setShowDemoTools}
        />
      )}
    </>
  );
}

function DemoPanel({
  page,
  modal,
  setPage,
  setModal,
  setMatchResult,
  visible,
  setVisible,
}: {
  page: Page;
  modal: Modal;
  setPage: (page: Page) => void;
  setModal: (modal: Modal) => void;
  setMatchResult: (result: MatchResult) => void;
  visible: boolean;
  setVisible: (visible: boolean) => void;
}) {
  const screens: { id: DemoScreen; label: string }[] = [
    {
      id: "auth",
      label:
        "\u0412\u0445\u043e\u0434 / \u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044f",
    },
    { id: "lobby", label: "\u041b\u043e\u0431\u0431\u0438" },
    {
      id: "waiting",
      label:
        "\u041e\u0436\u0438\u0434\u0430\u043d\u0438\u0435 \u0438\u0433\u0440\u043e\u043a\u0430",
    },
    {
      id: "game",
      label:
        "\u0418\u0433\u0440\u043e\u0432\u043e\u0439 \u0441\u0442\u043e\u043b",
    },
    { id: "profile", label: "Профиль" },
    {
      id: "create",
      label:
        "\u0421\u043e\u0437\u0434\u0430\u0442\u044c \u0438\u0433\u0440\u0443",
    },
    {
      id: "invite",
      label:
        "\u041f\u0440\u0438\u0433\u043b\u0430\u0441\u0438\u0442\u044c \u0438\u0433\u0440\u043e\u043a\u0430",
    },
    {
      id: "invite-success",
      label:
        "\u0412\u0437\u0430\u0438\u043c\u043d\u043e\u0435 \u043f\u0440\u0438\u0433\u043b\u0430\u0448\u0435\u043d\u0438\u0435",
    },
    {
      id: "marriage",
      label:
        "\u041e\u0431\u044a\u044f\u0432\u0438\u0442\u044c \u043c\u0430\u0440\u044c\u044f\u0436",
    },
    {
      id: "round",
      label:
        "\u0420\u0430\u0443\u043d\u0434 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043d",
    },
    { id: "victory", label: "\u041f\u043e\u0431\u0435\u0434\u0430" },
    {
      id: "defeat",
      label: "\u041f\u043e\u0440\u0430\u0436\u0435\u043d\u0438\u0435",
    },
  ];
  const select = (id: DemoScreen) => {
    setModal(null);
    if (id === "victory" || id === "defeat") {
      setPage("game");
      setMatchResult(id);
    } else if (
      id === "create" ||
      id === "invite" ||
      id === "invite-success" ||
      id === "marriage" ||
      id === "round"
    ) {
      setPage("game");
      setModal(id as Modal);
    } else setPage(id as Page);
    if (id === "victory" || id === "defeat") setMatchResult(id);
    if (__SHOW_DEMO_TOOLS__) {
      const params = new URLSearchParams(window.location.search);
      params.set("screen", id);
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}?${params}`,
      );
    }
  };
  if (!visible)
    return (
      <button className="demo-toggle" onClick={() => setVisible(true)}>
        Экраны
      </button>
    );
  return (
    <aside className="demo-panel">
      <div className="demo-heading">
        <b>Демо-экраны</b>
        <button onClick={() => setVisible(false)}>×</button>
      </div>
      <div className="demo-links">
        {screens.map((screen) => (
          <button
            className={
              page === screen.id || modal === screen.id ? "active" : ""
            }
            key={screen.id}
            onClick={() => select(screen.id)}
          >
            {screen.label}
          </button>
        ))}
      </div>
      <small>Панель работает только в режиме разработки.</small>
    </aside>
  );
}

export default App;
