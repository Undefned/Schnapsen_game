type MatchEndScreenProps = {
  result: "victory" | "defeat";
  mePoints: number;
  opponentPoints: number;
  targetPoints: number;
  roundsPlayed: number;
  onLobby: () => void;
  onRematch: () => void;
};

export function MatchEndScreen({
  result,
  mePoints,
  opponentPoints,
  targetPoints,
  roundsPlayed,
  onLobby,
  onRematch,
}: MatchEndScreenProps) {
  const won = result === "victory";

  return (
    <main className={`match-end-page ${won ? "won" : "lost"}`}>
      <section className="match-end-card">
        <div className="trophy-icon">♜</div>
        <h1>{won ? "Победа!" : "Поражение"}</h1>
        <p className="final-caption">Финальный счёт</p>
        <h2>
          {won ? (
            <>
              Вы <b>{mePoints}</b> — Соперник <b>{opponentPoints}</b>
            </>
          ) : (
            <>
              Вы <b>{mePoints}</b> — Соперник <b>{opponentPoints}</b>
            </>
          )}
        </h2>
        <div className="match-stat-row">
          <div>
            <b>{roundsPlayed}</b>
            <small>раундов</small>
          </div>
          <div>
            <b>{targetPoints}</b>
            <small>до победы</small>
          </div>
          <div>
            <b>{mePoints + opponentPoints}</b>
            <small>побед в раундах</small>
          </div>
        </div>
        <div className="match-end-actions">
          <button className="button primary" onClick={onLobby}>
            Вернуться в лобби
          </button>
          <button className="button secondary" onClick={onRematch}>
            Реванш
          </button>
        </div>
      </section>
    </main>
  );
}
