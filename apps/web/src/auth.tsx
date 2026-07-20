import { createContext, useContext, useState, ReactNode } from 'react';
import { apiLogin, apiRegister, apiLogout, RegisterInput, RegisterResult, LoginResult, saveSession, clearSession, loadUser, getToken, consumeSessionFromHash, SessionUser } from './api';

/**
 * The simplest possible auth state: remember the logged-in user and expose
 * login()/register()/logout(). No fancy state library — just React context +
 * localStorage.
 */
interface AuthValue {
  user: SessionUser | null;
  /**
   * Returns 'ok' + the session user on full login, or 'mfa' + the challenge
   * token when MFA is required. The user comes back so the caller can land the
   * session on that tenant's own subdomain before routing.
   */
  login: (username: string, password: string) => Promise<{ status: 'ok'; user: SessionUser } | { status: 'mfa'; mfaToken: string }>;
  /** Adopt a session obtained from the MFA second step. */
  adoptSession: (token: string, user: SessionUser) => void;
  register: (input: RegisterInput) => Promise<RegisterResult>;
  logout: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // On load, first adopt any session handed off from another subdomain (register
  // → {code}.eduscola.com), then restore a previous session from localStorage.
  const [user, setUser] = useState<SessionUser | null>(() => {
    consumeSessionFromHash();
    return getToken() ? loadUser() : null;
  });

  async function login(
    username: string,
    password: string,
  ): Promise<{ status: 'ok'; user: SessionUser } | { status: 'mfa'; mfaToken: string }> {
    const result: LoginResult = await apiLogin(username, password);
    if ('mfaRequired' in result) return { status: 'mfa', mfaToken: result.mfaToken };
    saveSession(result.token, result.user);
    setUser(result.user);
    return { status: 'ok', user: result.user };
  }

  /** Complete a login after the MFA second step (or any flow that yields a session). */
  function adoptSession(token: string, u: SessionUser): void {
    saveSession(token, u);
    setUser(u);
  }

  async function register(input: RegisterInput): Promise<RegisterResult> {
    const result = await apiRegister(input);
    // When verification is enforced the server returns no token — the caller
    // shows a "check your inbox" notice instead of entering the dashboard.
    if ('token' in result) {
      saveSession(result.token, result.user);
      setUser(result.user);
    }
    return result;
  }

  function logout(): void {
    void apiLogout(); // best-effort server-side revoke + cookie clear
    clearSession();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, login, adoptSession, register, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
