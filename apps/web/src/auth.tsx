import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { apiLogin, apiRegister, apiLogout, RegisterInput, RegisterResult, LoginResult, saveSession, clearSession, loadUser, getToken, consumeSessionFromHash, reconcileSessionWithHost, sessionHeaders, SessionUser } from './api';
import { releasePushOnSignOut } from './pwa/push';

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

  /**
   * Make the restored session agree with the school named by the host BEFORE
   * the app starts fetching (school memberships, 0036). A session for school A
   * held on school B's address is refused on every authenticated call, so
   * without this the user's first sight of the app is a wall of
   * "Token does not belong to this tenant subdomain".
   *
   * A no-op in the ordinary case (host and token agree, or no subdomain at all),
   * so single-school deployments and local dev are untouched.
   */
  useEffect(() => {
    if (user) void reconcileSessionWithHost();
    // Only on mount + when the account changes: the reconciler navigates, and
    // re-running it on every render could only loop.
  }, [user?.userId]);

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
    // Captured now: the session is cleared synchronously below, and both calls
    // need it. Order matters — the device is detached BEFORE the token is revoked.
    const headers = sessionHeaders();
    void releasePushOnSignOut(headers).finally(() => apiLogout(headers)); // best-effort server-side revoke + cookie clear
    clearSession();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, login, adoptSession, register, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  // i18n-ignore: a programming error, never shown to a user
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
