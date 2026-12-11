export type Session = {
  login: string;
  accessToken: string;
  refreshToken: string;
};

const STORAGE_KEY = "schnapsen.session";

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session>;
    if (!parsed.login || !parsed.accessToken) return null;
    return {
      login: parsed.login,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken ?? "",
    };
  } catch {
    return null;
  }
}

export function saveSession(session: Session) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem(STORAGE_KEY);
}
