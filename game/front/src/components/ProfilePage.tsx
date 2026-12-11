type ProfilePageProps = {
  login: string;
  onBack: () => void;
  onLogout: () => void;
  onLogoutAll: () => void;
};

const initials = (login: string) => (login || "??").slice(0, 2).toUpperCase();

export function ProfilePage({
  login,
  onBack,
  onLogout,
  onLogoutAll,
}: ProfilePageProps) {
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
        <button className="profile-action" onClick={onLogout}>
          Выйти из аккаунта
        </button>
        <button className="profile-action danger" onClick={onLogoutAll}>
          Выйти со всех устройств
        </button>
      </section>
    </main>
  );
}
