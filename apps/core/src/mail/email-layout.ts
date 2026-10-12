import { tenantSlugFromCode } from '@eduscola/contracts';

/**
 * The shared look and signature of every outgoing email.
 *
 * Every send goes through MailService.send, so the layout lives here once: a
 * white card on a light background, the school's name (and logo when one can be
 * reached by a mail client) in the header, the caller's own content, a signature
 * block, and a small footer. Callers keep composing only their message body.
 */

export type MailLang = 'fr' | 'en';

export interface MailSchool {
  name: string;
  /** An https URL a mail client can fetch. A data: URI is useless here (Gmail strips it). */
  logoUrl?: string | null;
  /** Brand accent (#rrggbb) for the top rule; falls back to the platform indigo. */
  color?: string | null;
}

const COPY = {
  fr: {
    regards: 'Cordialement,',
    team: (name: string) => `L’équipe ${name}`,
    noReply: 'Ceci est un message automatique, merci de ne pas y répondre.',
    via: 'Envoyé via EduScola',
  },
  en: {
    regards: 'Kind regards,',
    team: (name: string) => `The ${name} team`,
    noReply: 'This is an automatic message, please do not reply.',
    via: 'Sent via EduScola',
  },
} as const;

const PLATFORM = 'EduScola';
const DEFAULT_COLOR = '#4f46e5';

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const safeColor = (c: string | null | undefined): string => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_COLOR);

/** Plain text → paragraphs, for mails composed without HTML. */
function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/**
 * Public URL of a school's logo, served by the gateway's `GET /tenants/logo`
 * (tenant read from the Host). Only when per-school subdomains are live — the
 * wildcard vhost is what makes the URL reachable from a recipient's mail client.
 */
export function schoolLogoUrl(code: string): string | null {
  const domain = process.env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
  if (process.env.TENANT_SUBDOMAINS !== 'true' || !domain) return null;
  return `https://${tenantSlugFromCode(code)}.${domain}/api/tenants/logo`;
}

export function renderEmail(input: {
  text: string;
  html?: string;
  school?: MailSchool | null;
  lang?: MailLang;
  /** Replies reach a real inbox; otherwise the footer says not to reply. */
  replyable: boolean;
}): { text: string; html: string } {
  const lang = input.lang ?? 'fr';
  const c = COPY[lang];
  const name = input.school?.name?.trim() || PLATFORM;
  const accent = safeColor(input.school?.color);

  const header = input.school?.logoUrl && /^https:\/\//i.test(input.school.logoUrl)
    ? `<img src="${escapeHtml(input.school.logoUrl)}" alt="${escapeHtml(name)}" height="40" style="display:block;max-height:40px;width:auto;border:0">`
    : `<span style="font-size:18px;font-weight:700;color:#111827">${escapeHtml(name)}</span>`;

  const footer = [input.replyable ? null : c.noReply, input.school ? c.via : null].filter(Boolean).join(' · ');

  const html =
    `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border-top:4px solid ${accent};font-family:system-ui,Segoe UI,Arial,sans-serif;color:#1f2937">` +
    `<tr><td style="padding:20px 28px 8px">${header}</td></tr>` +
    `<tr><td style="padding:8px 28px 4px;font-size:15px;line-height:1.55">${input.html ?? textToHtml(input.text)}</td></tr>` +
    `<tr><td style="padding:8px 28px 24px;font-size:15px;line-height:1.5">` +
    `<p style="margin:18px 0 0;color:#374151">${c.regards}<br><strong>${escapeHtml(c.team(name))}</strong></p></td></tr>` +
    `</table>` +
    (footer ? `<p style="max-width:560px;margin:12px auto 0;font-family:system-ui,Segoe UI,Arial,sans-serif;font-size:12px;color:#9ca3af;text-align:center">${escapeHtml(footer)}</p>` : '') +
    `</td></tr></table></body></html>`;

  const text = `${input.text.trimEnd()}\n\n${c.regards}\n${c.team(name)}` + (footer ? `\n\n${footer}` : '');
  return { text, html };
}
