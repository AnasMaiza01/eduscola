import { Body, Controller, Logger, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { getMany, setMany } from './translation-cache';

/**
 * Machine-translation endpoint powering the app's whole-page auto-translate.
 * The web app posts a batch of UI strings; we translate them with the same LLM
 * the AI assistant uses (Mistral) and cache the results so repeated strings are
 * free. Data protection is instructed in the prompt: proper nouns, names,
 * emails, codes and numbers are kept unchanged. If no MISTRAL_API_KEY is set
 * (or the call fails), we return the originals — the UI just stays English.
 *
 * The cache lives in Redis (see ./translation-cache), NOT in this process: an
 * LLM translation costs ~0.33 s per string against ~16 ms for a cache hit, so
 * a cache that emptied on every restart put that cold path back in front of
 * the first user after each deploy.
 */

const MISTRAL_URL = 'https://api.mistral.ai/v1/chat/completions';
const MAX_BATCH = 100;

/**
 * Auth-failure cooldown. When Mistral rejects the key (401/403) the key is
 * wrong, and it will still be wrong on the next chunk 250 ms later — yet the
 * controller re-called Mistral for EVERY chunk, ~100–230 ms each, serialised
 * behind the SPA's auto-translator, and answered the originals anyway. With a
 * placeholder key in production that was every render of every list, paid
 * for in latency and in pointless outbound calls, translating nothing.
 *
 * So the first rejection is remembered and Mistral is not called again until
 * the window passes; meanwhile the endpoint answers the originals at once —
 * the same fallback it always used, only without the wait. Time-based, so a
 * corrected key simply starts working on the next call after the window: no
 * restart, no flag. Only auth failures are remembered — a 5xx or a network
 * blip is transient and keeps retrying as before.
 */
const AUTH_COOLDOWN_MS = Math.max(0, Number(process.env.MISTRAL_AUTH_COOLDOWN_MS ?? 10 * 60 * 1000) || 10 * 60 * 1000);
let authFailedUntil = 0;
const log = new Logger('I18nController');

class MistralAuthError extends Error {
  constructor(public readonly status: number) {
    super(`mistral ${status}`);
  }
}

function systemPrompt(langName: string): string {
  return (
    `You are a UI translation engine for a school-management web application. ` +
    `Translate each input string into ${langName}. ` +
    `Keep UNCHANGED: proper nouns, people's names, email addresses, identifiers/codes ` +
    `(e.g. "ING-BIBD-2"), URLs, and numbers. Preserve punctuation, capitalisation style, ` +
    `and any leading/trailing whitespace. ` +
    (/fran[cç]ais|french/i.test(langName)
      ? `Terminology: this is a UNIVERSITY product — always translate "student" as "étudiant" ` +
        `(plural "étudiants"), never "élève". `
      : ``) +
    `Output PLAIN TEXT: never add markdown, bold, ` +
    `italics or any other formatting the input does not already contain. Return ONLY a ` +
    `JSON array of strings — the translations, in the same order and with the same length ` +
    `as the input array. No commentary.`
  );
}

/**
 * Drop markdown emphasis the model invented.
 *
 * Translations are written straight into DOM text nodes, so anything the model
 * adds is rendered literally rather than interpreted. Asked for French, it
 * likes to emphasise product names, and the Users page shipped
 * "Compte **Teams**" and "les identifiants **TEAMS_***" to real users
 * (feedback #378) — the prompt asks it not to, but a prompt is not a
 * guarantee and the answer is cached for a week, so the same bad string would
 * be served long after the model moved on.
 *
 * Only `**` is removed, and only when the SOURCE had none: a source that
 * legitimately contains `**` keeps it, and a legitimate single `*` (the
 * `TEAMS_*` env glob on that very page) is untouched. Stripping the pairs left
 * to right turns `**TEAMS_***` back into `TEAMS_*`.
 */
/**
 * "student" is "étudiant" on this product (feedback #499: a payment form said
 * "élève"). The prompt asks for it, but a prompt is not a guarantee, so the same
 * rule is applied to the answer before it is cached. Only when the source says
 * "student", so a genuine "élève" elsewhere is left alone.
 */
function frenchStudentTerm(target: string, source: string, translation: string): string {
  if (target !== 'fr' || !/student/i.test(source)) return translation;
  return translation
    .replace(/\bélèves\b/g, 'étudiants').replace(/\bélève\b/g, 'étudiant')
    .replace(/\bÉlèves\b/g, 'Étudiants').replace(/\bÉlève\b/g, 'Étudiant');
}

function stripInventedMarkdown(source: string, translation: string): string {
  if (source.includes('**') || !translation.includes('**')) return translation;
  return translation.split('**').join('');
}

async function callMistral(apiKey: string, langName: string, texts: string[]): Promise<string[]> {
  const res = await fetch(MISTRAL_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: (process.env.MISTRAL_MODEL ?? '').trim() || 'mistral-small-latest',
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt(langName) },
        { role: 'user', content: JSON.stringify(texts) },
      ],
    }),
  });
  if (res.status === 401 || res.status === 403) throw new MistralAuthError(res.status);
  if (!res.ok) throw new Error(`mistral ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  let content = (data.choices?.[0]?.message?.content ?? '').trim();
  // Strip ``` fences if the model wrapped the JSON.
  content = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const arr = JSON.parse(content);
  if (!Array.isArray(arr) || arr.length !== texts.length) throw new Error('unexpected translation shape');
  return arr.map((x) => String(x));
}

const LANG_NAMES: Record<string, string> = { fr: 'French', en: 'English', ar: 'Arabic', es: 'Spanish', de: 'German' };

@Controller('i18n')
@UseGuards(AuthGuard)
export class I18nController {
  @Post('translate')
  async translate(@Body() body: { texts?: unknown; target?: unknown }): Promise<{ translations: string[] }> {
    const target = String((body?.target ?? 'fr') as string).toLowerCase();
    const texts = Array.isArray(body?.texts) ? body!.texts!.slice(0, MAX_BATCH).map((t) => String(t)) : [];
    if (texts.length === 0 || target === 'en') return { translations: texts };

    const langName = LANG_NAMES[target] ?? target;
    // Repairs entries cached before the rule existed, without waiting out the week-long TTL.
    const out: (string | null)[] = (await getMany(target, texts)).map((v, i) => (v === null ? null : frenchStudentTerm(target, texts[i], v)));
    const missIdx = out.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
    const apiKey = (process.env.MISTRAL_API_KEY ?? '').trim();

    const coolingDown = Date.now() < authFailedUntil;
    if (missIdx.length > 0 && apiKey && !coolingDown) {
      const miss = missIdx.map((i) => texts[i]);
      try {
        const translated = await callMistral(apiKey, langName, miss);
        const fresh: Array<{ source: string; translation: string }> = [];
        missIdx.forEach((idx, k) => {
          // Sanitise BEFORE caching, or the cache preserves the defect for a week.
          const tr = frenchStudentTerm(target, texts[idx], stripInventedMarkdown(texts[idx], translated[k] ?? texts[idx]));
          fresh.push({ source: texts[idx], translation: tr });
          out[idx] = tr;
        });
        // Best-effort and awaited: the next request for these strings should
        // find them, and the write is a single pipelined round trip.
        await setMany(target, fresh);
      } catch (err) {
        if (err instanceof MistralAuthError) {
          authFailedUntil = Date.now() + AUTH_COOLDOWN_MS;
          log.warn(`Mistral rejected MISTRAL_API_KEY (HTTP ${err.status}) — translation paused for ${Math.round(AUTH_COOLDOWN_MS / 1000)}s; the UI stays in its source language meanwhile`);
        }
        // best-effort: leave the misses as their originals (UI stays English)
        missIdx.forEach((idx) => (out[idx] = texts[idx]));
      }
    } else {
      missIdx.forEach((idx) => (out[idx] = texts[idx]));
    }
    return { translations: out.map((v, i) => v ?? texts[i]) };
  }
}
