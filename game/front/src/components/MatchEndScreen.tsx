type MatchEndScreenProps = {
  result: "victory" | "defeat";
  onLobby: () => void;
  onRematch: () => void;
};

export function MatchEndScreen({
  result,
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
              Вы <b>7</b> — Соперник <b>3</b>
            </>
          ) : (
            <>
              Вы <b>3</b> — Соперник <b>7</b>
            </>
          )}
        </h2>
        <div className="match-stat-row">
          <div>
            <b>6</b>
            <small>раундов</small>
          </div>
          <div>
            <b>68</b>
            <small>сред. счёт</small>
          </div>
          <div>
            <b>2</b>
            <small>марьяжа</small>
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
