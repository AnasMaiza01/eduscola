import { Injectable, NestMiddleware } from '@nestjs/common';

/**
 * Hardened HTTP response headers (Layer 4.3), applied at the very edge.
 *
 * The always-on set is safe for a JSON API + SPA and non-breaking: nosniff,
 * frame-deny, referrer policy, a locked-down permissions policy, and removing
 * the framework fingerprint. The two headers that CAN break things if
 * mis-set — HSTS (pins HTTPS for a year) and CSP — are opt-in via env so you
 * enable them deliberately once TLS and asset origins are settled:
 *
 *   SECURITY_HSTS=true                 → Strict-Transport-Security, 1y + subdomains + preload
 *   SECURITY_CSP="default-src 'self'"  → Content-Security-Policy (verbatim value)
 *
 * Disable the whole middleware with SECURITY_HEADERS=false if ever needed.
 */
@Injectable()
export class SecurityHeadersMiddleware implements NestMiddleware {
  use(req: any, res: any, next: () => void): void {
    if (process.env.SECURITY_HEADERS === 'false') return next();

    // Never advertise the stack.
    res.removeHeader?.('X-Powered-By');

    // Always-on, non-breaking hardening.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');

    // Opt-in: pin HTTPS. Only emit over a secure request or when explicitly forced,
    // so we never brick plain-HTTP dev by pinning it.
    if (process.env.SECURITY_HSTS === 'true' && (req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.SECURITY_HSTS_FORCE === 'true')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }

    // Opt-in: Content-Security-Policy (verbatim from env — you own the exact value).
    const csp = process.env.SECURITY_CSP?.trim();
    if (csp) res.setHeader('Content-Security-Policy', csp);

    next();
  }
}
