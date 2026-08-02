import { BadRequestException, GoneException, NotFoundException } from '@nestjs/common';
import type { ZodError } from 'zod';
import { UserClaims } from '../auth/auth.service';
import { AdminActor } from '../core-client.service';

/** Express request after ContextMiddleware has stamped the verified claims. */
export interface RequestWithUser {
  user?: UserClaims;
}

/** The acting super admin, for the audit trail. The guard guarantees req.user. */
export function actorOf(req: RequestWithUser): AdminActor {
  const u = req.user!;
  return { userId: u.userId, email: u.email };
}

/** First zod issue message, for a 400 response. */
export function firstIssue(err: ZodError): string {
  return err.issues[0]?.message ?? 'invalid request';
}

/**
 * Map a core RPC error to an HTTP status: a "not found" from the repo becomes a
 * 404, a tenant whose 15-day undo window has passed becomes a 410 Gone (the
 * restore target no longer exists), anything else a 400. Core throws plain
 * Errors across the bus, so we match on the message.
 */
export function mapCoreError(e: unknown): never {
  const msg = (e as Error).message ?? 'request failed';
  if (/permanently deleted/i.test(msg)) throw new GoneException(msg);
  if (/not found/i.test(msg)) throw new NotFoundException(msg);
  throw new BadRequestException(msg);
}
