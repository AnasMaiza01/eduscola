import { createContext, useContext, useState, ReactNode } from 'react';
import { apiLogin, apiRegister, RegisterInput, RegisterResult, saveSession, clearSession, loadUser, getToken, consumeSessionFromHash, SessionUser } from './api';

/**
 * The simplest possible auth state: remember the logged-in user and expose
 * login()/register()/logout(). No fancy state library — just React context +
 * localStorage.
 */
interface AuthValue {
  user: SessionUser | null;
  login: (username: string, password: string) => Promise<void>;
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

  async function login(username: string, password: string): Promise<void> {
    const { token, user } = await apiLogin(username, password);
    saveSession(token, user);
    setUser(user);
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
    clearSession();
    setUser(null);
  }

  return <AuthContext.Provider value={{ user, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
