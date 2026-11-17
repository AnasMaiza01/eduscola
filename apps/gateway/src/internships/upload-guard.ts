import { ForbiddenException, HttpException, HttpStatus, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { execFile } from 'child_process';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { randomUUID } from 'crypto';

/**
 * Upload protections specific to internship paperwork, on top of the platform's
 * edge middleware (opt-in rate limit, Origin check):
 *
 * - Bearer only: an upload must carry its token in the Authorization header,
 *   never only in a cookie, so a cross-site form can never post one (CSRF).
 * - A per-user, per-tenant fixed window (INTERNSHIP_UPLOAD_RATE uploads per 10
 *   minutes, default 30) — always on, independently of RATE_LIMIT.
 * - An optional antivirus: when UPLOAD_SCAN_COMMAND is set (e.g.
 *   "clamdscan --no-summary"), the file is scanned before it is stored. Exit 0 =
 *   clean, 1 = infected (refused), anything else = scanner failure → refused
 *   (fail closed: a configured scanner that cannot run must not wave files through).
 */
const WINDOW_MS = 10 * 60_000;
const hits = new Map<string, { count: number; resetAt: number }>();

function limit(): number {
  const n = Number(process.env.INTERNSHIP_UPLOAD_RATE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 30;
}

export function assertUploadAllowed(req: any, tenantId: string, userId: string | null, now = Date.now()): void {
  const header = req?.headers?.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    throw new ForbiddenException('uploads require an Authorization header');
  }
  const k = `${tenantId}:${userId ?? 'anon'}`;
  const b = hits.get(k);
  if (!b || b.resetAt <= now) {
    hits.set(k, { count: 1, resetAt: now + WINDOW_MS });
  } else if (++b.count > limit()) {
    throw new HttpException(`too many uploads — try again in ${Math.ceil((b.resetAt - now) / 1000)} s`, HttpStatus.TOO_MANY_REQUESTS);
  }
  if (hits.size > 10_000) for (const [key, v] of hits) if (v.resetAt <= now) hits.delete(key);
}

/** Run the configured scanner on the bytes, or do nothing when none is configured. */
export async function scanUpload(buffer: Buffer): Promise<void> {
  const cmd = (process.env.UPLOAD_SCAN_COMMAND ?? '').trim();
  if (!cmd) return;
  const [bin, ...args] = cmd.split(/\s+/);
  // Under the repo, like the document renderer's scratch dir (a snap-confined tool cannot read /tmp).
  const dir = join(process.cwd(), '.tmp-upload-scan');
  const file = join(dir, randomUUID());
  await mkdir(dir, { recursive: true });
  await writeFile(file, buffer, { mode: 0o600 });
  try {
    const code = await new Promise<number>((resolve) => {
      execFile(bin, [...args, file], { timeout: 60_000 }, (err) => {
        if (!err) return resolve(0);
        const c = (err as { code?: unknown }).code;
        resolve(typeof c === 'number' ? c : -1);
      });
    });
    if (code === 1) throw new BadRequestException('the file was refused by the antivirus');
    if (code !== 0) throw new ServiceUnavailableException('the antivirus could not check the file — try again later');
  } finally {
    await rm(file, { force: true });
  }
}
