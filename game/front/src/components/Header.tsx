import { Brand } from "./Brand";

type HeaderProps = {
  login: string;
  onHome: () => void;
  onProfile: () => void;
};

const initials = (login: string) => (login || "??").slice(0, 2).toUpperCase();

export function Header({ login, onHome, onProfile }: HeaderProps) {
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
          <span className="avatar">{initials(login)}</span>
          <span>
            <b>{login}</b>
            <small>онлайн</small>
          </span>
        </button>
      </div>
    </header>
  );
}
