import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';

/**
 * Machine-translation endpoint powering the app's whole-page auto-translate.
 * The web app posts a batch of UI strings; we translate them with the same LLM
 * the AI assistant uses (Mistral) and cache results in-process so repeated
 * strings are free. Data protection is instructed in the prompt: proper nouns,
 * names, emails, codes and numbers are kept unchanged. If no MISTRAL_API_KEY is
 * set (or the call fails), we return the originals — the UI just stays English.
 */

const MISTRAL_URL = 'https://api.mistral.ai/v1/chat/completions';
// `${target}:${source}` -> translation. Small unbounded-ish cache; UI string
// space is finite, so this stays modest and avoids re-hitting the LLM.
const CACHE = new Map<string, string>();
const MAX_BATCH = 100;

function systemPrompt(langName: string): string {
  return (
    `You are a UI translation engine for a school-management web application. ` +
    `Translate each input string into ${langName}. ` +
    `Keep UNCHANGED: proper nouns, people's names, email addresses, identifiers/codes ` +
    `(e.g. "ING-BIBD-2"), URLs, and numbers. Preserve punctuation, capitalisation style, ` +
    `and any leading/trailing whitespace. Return ONLY a JSON array of strings — the ` +
    `translations, in the same order and with the same length as the input array. No commentary.`
  );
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
    const out: (string | null)[] = texts.map((t) => CACHE.get(`${target}:${t}`) ?? null);
    const missIdx = out.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
    const apiKey = (process.env.MISTRAL_API_KEY ?? '').trim();

    if (missIdx.length > 0 && apiKey) {
      const miss = missIdx.map((i) => texts[i]);
      try {
        const translated = await callMistral(apiKey, langName, miss);
        missIdx.forEach((idx, k) => {
          const tr = translated[k] ?? texts[idx];
          CACHE.set(`${target}:${texts[idx]}`, tr);
          out[idx] = tr;
        });
      } catch {
        // best-effort: leave the misses as their originals (UI stays English)
        missIdx.forEach((idx) => (out[idx] = texts[idx]));
      }
    } else {
      missIdx.forEach((idx) => (out[idx] = texts[idx]));
    }
    return { translations: out.map((v, i) => v ?? texts[i]) };
  }
}
