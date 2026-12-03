type ProfilePageProps = {
  onBack: () => void;
  onLogout: () => void;
  onLogoutAll: () => void;
};

export function ProfilePage({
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
        <div className="profile-avatar">МК</div>
        <h1>Max_Krams</h1>
        <p>ID: user_8841</p>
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
