import { useEffect, useState } from "react";
import type { LobbyGame } from "../api";

type ProfilePageProps = {
  login: string;
  history: LobbyGame[];
  onBack: () => void;
  onLogout: () => void;
  onLogoutAll: () => void;
};

const initials = (login: string) => (login || "??").slice(0, 2).toUpperCase();

const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
};

function HistoryRow({ game }: { game: LobbyGame }) {
  const opponent = game.players.find(
    (player) => player.playerId !== game.myPlayerId,
  );
  const myWins = game.myRoundsWon;
  const oppWins = opponent?.roundsWon ?? 0;
  const tied =
    myWins === oppWins &&
    game.roundWinnerPlayerId !== game.myPlayerId &&
    game.roundWinnerPlayerId !== opponent?.playerId;
  const won =
    !tied &&
    (myWins > oppWins ||
      (myWins === oppWins && game.roundWinnerPlayerId === game.myPlayerId));
  return (
    <div className="history-row">
      <div className="history-main">
        <b>
          #{game.gameId} · {opponent?.login ?? "Соперник"}
        </b>
        <small>
          до {game.pointsToWin}{" "}
          {plural(game.pointsToWin, "победы", "побед", "побед")} ·{" "}
          {game.moveTimeLimit} сек на ход
        </small>
      </div>
      <span className="history-score">
        {myWins} : {oppWins}
      </span>
      <span className={`history-result ${tied ? "tie" : won ? "win" : "loss"}`}>
        {tied ? "Ничья" : won ? "Победа" : "Поражение"}
      </span>
    </div>
  );
}

export function ProfilePage({
  login,
  history,
  onBack,
  onLogout,
  onLogoutAll,
}: ProfilePageProps) {
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHistoryOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [historyOpen]);

  return (
    <main className="profile-page">
      <section className="profile-card">
        <button
          className="profile-back"
          onClick={onBack}
          aria-label="Вернуться в лобби"
        >
          ←
        </button>
        <div className="profile-avatar">{initials(login)}</div>
        <h1>{login}</h1>
        <p>Игрок Schnapsen 66</p>
        <div className="profile-divider" />
        <h2>Аккаунт</h2>
        <button
          className="profile-action"
          onClick={() => setHistoryOpen(true)}
        >
          История игр
        </button>
        <button className="profile-action" onClick={onLogout}>
          Выйти из аккаунта
        </button>
        <button className="profile-action danger" onClick={onLogoutAll}>
          Выйти со всех устройств
        </button>
      </section>
      {historyOpen && (
        <div
          className="modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setHistoryOpen(false);
          }}
        >
          <section
            className="modal-card profile-history-card"
            role="dialog"
            aria-modal="true"
            aria-label="История игр"
          >
            <button
              className="modal-x"
              onClick={() => setHistoryOpen(false)}
              aria-label="Закрыть историю игр"
            >
              ×
            </button>
            <span className="eyebrow">АРХИВ МАТЧЕЙ</span>
            <h2>История игр</h2>
            {history.length === 0 ? (
              <p className="muted">Завершённых игр пока нет.</p>
            ) : (
              <div className="profile-history-list">
                {history.map((game) => (
                  <HistoryRow key={game.gameId} game={game} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
