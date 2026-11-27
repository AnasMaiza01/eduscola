import { ACADEMIC_YEAR_HEADER } from '@eduscola/contracts';
import { UserClaims } from '../auth/auth.service';
import { clientIp } from '../client-ip';

/**
 * Who the assistant is working for, taken from the verified request and from
 * nothing else: the model never supplies a user, a school, a role or a year.
 */
export interface AssistantCaller {
  user: UserClaims;
  /** Headers that make a loopback call BE this user's own request. */
  headers: Record<string, string>;
  /** This gateway, reached over loopback. */
  baseUrl: string;
  correlationId: string;
}

type IncomingRequest = {
  user?: UserClaims;
  headers: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
  socket?: { localPort?: number; remoteAddress?: string };
  ip?: string;
};

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? '';
}

/** The session token exactly as ContextMiddleware reads it: header first, then cookie. */
function sessionToken(req: IncomingRequest): string {
  const header = one(req.headers['authorization']);
  return header.startsWith('Bearer ') ? header.slice(7) : (req.cookies?.token ?? '');
}

export function callerOf(req: IncomingRequest, correlationId: string): AssistantCaller {
  const user = req.user;
  const token = sessionToken(req);
  if (!user || !token) throw new Error('assistant caller needs an authenticated request');
  const year = one(req.headers[ACADEMIC_YEAR_HEADER]);
  const port = req.socket?.localPort ?? Number(process.env.GATEWAY_PORT);
  return {
    user,
    correlationId,
    baseUrl: `http://127.0.0.1:${port}`,
    headers: {
      Authorization: `Bearer ${token}`,
      // The school of the TOKEN: a loopback call has no subdomain to resolve it from.
      'X-Tenant-Code': user.tenantId,
      ...(year ? { [ACADEMIC_YEAR_HEADER]: year } : {}),
      // Session fingerprinting binds a token to its browser; loopback is a
      // trusted proxy peer, so these carry the user's own values through.
      'User-Agent': one(req.headers['user-agent']),
      'X-Real-IP': clientIp(req),
      'X-Correlation-Id': correlationId,
    },
  };
}
