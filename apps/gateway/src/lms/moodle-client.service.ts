import { Injectable } from '@nestjs/common';

/**
 * A thin wrapper over the Moodle REST web-service endpoint
 * (`/webservice/rest/server.php`), shared by every controller that needs to
 * call Moodle (LmsController's existing user sync, and ElearningController's
 * course/enrollment/assignment/grade calls). Config is env-only — MOODLE_URL
 * + MOODLE_WS_TOKEN — matching how every other external-service credential in
 * this codebase is wired (Mistral, Teams, Brevo): no per-tenant DB config, no
 * UI edit form, safe-off by default.
 *
 * Moodle's REST params use PHP-array bracket notation for nested structures
 * (e.g. `users[0][username]=jdoe`) — `flatten()` builds that from a plain JS
 * object/array so callers pass `{ users: [{...}] }` instead of hand-building
 * URLSearchParams per call.
 */
@Injectable()
export class MoodleClient {
  get configured(): boolean {
    return !!(process.env.MOODLE_URL && process.env.MOODLE_WS_TOKEN);
  }

  private get base(): string | null {
    const url = process.env.MOODLE_URL;
    return url ? url.replace(/\/$/, '') : null;
  }

  private get token(): string | null {
    return process.env.MOODLE_WS_TOKEN ?? null;
  }

  /** Standard Moodle site role ids (stock install) — overridable for customized sites. */
  roleId(role: 'student' | 'teacher' | 'editingteacher'): number {
    const envKey = `MOODLE_ROLE_${role.toUpperCase()}`;
    const override = Number(process.env[envKey]);
    if (Number.isFinite(override) && override > 0) return override;
    return role === 'student' ? 5 : role === 'editingteacher' ? 3 : 4;
  }

  async call<T = unknown>(wsfunction: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.base || !this.token) throw new Error('Moodle is not configured (set MOODLE_URL and MOODLE_WS_TOKEN)');
    const body = new URLSearchParams({
      wstoken: this.token,
      wsfunction,
      moodlewsrestformat: 'json',
      ...flatten(params),
    });
    const res = await fetch(`${this.base}/webservice/rest/server.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) throw new Error(`Moodle returned HTTP ${res.status}`);
    const data = await res.json();
    // Moodle answers errors as a 200 with an {exception,message} JSON body.
    if (data && typeof data === 'object' && !Array.isArray(data) && 'exception' in (data as Record<string, unknown>)) {
      const d = data as { message?: string; exception?: string };
      throw new Error(d.message ?? d.exception ?? 'Moodle web service error');
    }
    return data as T;
  }

  /** `core_webservice_get_site_info` — a lightweight "is the URL+token valid?" check. */
  async testConnection(): Promise<{ ok: true; siteName: string | null } | { ok: false; error: string }> {
    try {
      const info = await this.call<{ sitename?: string }>('core_webservice_get_site_info');
      return { ok: true, siteName: info?.sitename ?? null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

function flatten(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (obj === null || obj === undefined) return out;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => Object.assign(out, flatten(item, `${prefix}[${i}]`)));
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const key = prefix ? `${prefix}[${k}]` : k;
      if (v === null || v === undefined) continue;
      if (typeof v === 'object') Object.assign(out, flatten(v, key));
      else out[key] = String(v);
    }
    return out;
  }
  out[prefix] = String(obj);
  return out;
}
