import { GATEWAY_URL } from './env';

/**
 * Tiny HTTP helper for the seed + fixtures. Talks to the TEST gateway only.
 */
export interface Session {
  token: string;
  user: { userId: string; tenantId: string; school: string; role: string | null };
}

export async function api<T = any>(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
  return json as T;
}

/** Log in against the test gateway and return the SPA's session shape. */
export async function login(email: string, password: string): Promise<Session> {
  const body = await api<{ token?: string; user?: Session['user']; mfaRequired?: boolean }>('/auth/login', {
    method: 'POST',
    body: { username: email, password },
  });
  if (!body.token || !body.user) throw new Error(`login for ${email} returned no session (MFA on?)`);
  return { token: body.token, user: body.user };
}

/** Wait until the test gateway answers /health (webServer already gates this). */
export async function waitForGateway(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${GATEWAY_URL}/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`gateway ${GATEWAY_URL} never became healthy`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
