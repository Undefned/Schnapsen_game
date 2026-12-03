import { Brand } from "./Brand";

type HeaderProps = {
  onExit: () => void;
  onHome: () => void;
  onProfile: () => void;
};

export function Header({ onExit, onHome, onProfile }: HeaderProps) {
  return (
    <header className="topbar">
      <Brand compact onClick={onHome} />
      <div className="user-pill">
        <button
          className="profile-trigger"
          onClick={onProfile}
          type="button"
          aria-label="Открыть профиль"
        >
          <span className="avatar">МК</span>
          <span>
            <b>Max_Krams</b>
            <small>ID: user_8841</small>
          </span>
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="Выйти из аккаунта"
          title="Выйти из аккаунта"
          onClick={onExit}
        >
          →
        </button>
      </div>
    </header>
  );
}
