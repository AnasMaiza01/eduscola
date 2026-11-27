import { AssistantCaller } from './caller';

const TIMEOUT_MS = 20_000;

/** A route answered with an error status. `message` is the route's own message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * EduScola's own HTTP API, called over loopback AS the user the assistant works
 * for. This is the only way a tool reads or changes anything: every guard, role
 * permission, row-level scope, validation, audit entry and rate limit of the
 * route applies exactly as it does to the same click in the interface.
 */
export class ApiClient {
  constructor(private readonly caller: AssistantCaller) {}

  get<T = unknown>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') qs.set(k, String(v));
    const suffix = qs.toString();
    return this.send<T>('GET', suffix ? `${path}?${suffix}` : path);
  }
  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.send<T>('POST', path, body ?? {});
  }
  patch<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.send<T>('PATCH', path, body);
  }
  put<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.send<T>('PUT', path, body);
  }
  delete<T = unknown>(path: string): Promise<T> {
    return this.send<T>('DELETE', path);
  }

  private async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    // Paths are built by the tool catalogue from validated arguments; this keeps
    // a stray value from turning into another host or an absolute URL.
    if (!path.startsWith('/') || path.startsWith('//')) throw new ApiError(400, 'Invalid path');
    let res: Response;
    try {
      res = await fetch(`${this.caller.baseUrl}${path}`, {
        method,
        headers: { ...this.caller.headers, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ApiError(504, 'The request did not complete.');
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const raw = (json as { message?: unknown } | null)?.message;
      const message = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : `Request failed (${res.status})`;
      throw new ApiError(res.status, message.slice(0, 300));
    }
    return json as T;
  }
}
