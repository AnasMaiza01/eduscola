import jwt from 'jsonwebtoken';
import { loadDotenv } from '@eduscola/bus';

// See lib/redis.ts for why this runs here (module-level GATEWAY_URL read below
// would otherwise race a worker's own loadDotenv() call in main()).
loadDotenv(process.cwd());

/**
 * PDF/import/Moodle-sync/reporting all already exist as real, tested HTTP
 * endpoints on the gateway (PdfService, ImportController, LmsController,
 * PaymentsController) — that logic is gateway-side and deliberately stays
 * there (see CLAUDE.md "Gateway-side services"). Rather than fork it into a
 * second implementation living in a worker process, these workers call
 * THROUGH to the same endpoints a signed-in Admin would hit — the queue adds
 * retries/backoff/decoupling around already-correct behaviour instead of
 * duplicating it.
 *
 * Auth: a short-lived (5 min) internal Admin token, minted from AUTH_SECRET —
 * the same escape hatch scripts/load-next-feedback.sh and the iTeam importers
 * already use for exactly this (a trusted server-side caller, no human
 * session). Scoped to ONE tenant per token, matching a real login.
 */
function internalToken(tenantCode: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET is not set — cannot mint an internal worker token');
  return jwt.sign(
    { userId: 'eduscola-worker', email: `worker@${tenantCode}.internal`, tenantId: tenantCode, role: 'Admin' },
    secret,
    { algorithm: 'HS256', expiresIn: 300 },
  );
}

const GATEWAY_URL = process.env.INTERNAL_GATEWAY_URL ?? process.env.GATEWAY_URL ?? 'http://localhost:4020';

export async function internalGatewayRequest(
  tenantCode: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown; buffer: Buffer }> {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Code': tenantCode,
      Authorization: `Bearer ${internalToken(tenantCode)}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!res.ok) {
    let message = buffer.toString('utf8').slice(0, 300);
    try { message = JSON.parse(message).message ?? message; } catch { /* not JSON, e.g. a PDF error page never happens but stay safe */ }
    throw new Error(`${method} ${path} → ${res.status}: ${message}`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  const json = contentType.includes('application/json') ? JSON.parse(buffer.toString('utf8')) : null;
  return { status: res.status, json, buffer };
}
