import { existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Dev Mistral chat — a developer's Q&A panel on the DEV stack ("what is this
 * page for?", "what does this module do?", anything else about the codebase).
 * Mounted inside the Dev Editor service, so it inherits that service's trust
 * model unchanged: loopback only, reached through Vite's `/__dev-editor` proxy,
 * callers authenticated with the app's own Admin session token. Nothing here
 * exists in a production build or on the production stack.
 *
 * Grounding is resolved SERVER-SIDE from the page URL alone: the route table in
 * apps/web/src/App.tsx maps the path to a page component file, `?tab=` to the
 * component that tab embeds, and NAVIGATION.md / CLAUDE.md contribute the
 * matching passages. The client never names a file, so this endpoint cannot be
 * turned into "read any file in the repo".
 *
 * The navbar/sidebar/header (apps/web/src/shell/AppShell.tsx) is ALWAYS
 * included too, on every page — it isn't resolved from the route because
 * every route renders inside it, so "which page" doesn't apply. It's a fixed
 * constant (SHELL_FILE), never client-supplied, so this doesn't reopen the
 * "no arbitrary file read" door above.
 *
 * What leaves the box: the question, the conversation so far, and the grounding
 * text (app source + docs) go to api.mistral.ai. No .env value is ever read into
 * a prompt — only MISTRAL_API_KEY is read, into the Authorization header.
 *
 *   GET  /api/mistral/status   { configured, model }
 *   POST /api/mistral/chat     { messages: [{role, content}], page: { path, search? } }
 *                              → { answer, model, grounding }
 */

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8000;
const PAGE_SOURCE_CHARS = 40_000;
const TAB_SOURCE_CHARS = 25_000;
const CLAUDE_EXCERPT_CHARS = 6_000;
const SHELL_SOURCE_CHARS = 40_000;
/** The navbar/header/sidebar shell every dashboard page renders inside — fixed, not client-supplied, so including it always is safe under the "no arbitrary file read" rule below. */
const SHELL_FILE = 'apps/web/src/shell/AppShell.tsx';
const MISTRAL_URL = process.env.DEV_MISTRAL_URL || 'https://api.mistral.ai/v1/chat/completions';
const TIMEOUT_MS = 90_000;

/** Guard/wrapper components that appear around a page in a <Route element>, never the page itself. */
const WRAPPERS = new Set([
  'AdminOnly', 'StaffOnly', 'FeatureGate', 'ModuleGuard', 'EvaluationsAccess', 'ProtectedRoute',
  'MergedIntoScolarite', 'MergedIntoFinances', 'Navigate', 'Suspense', 'Route',
]);

export function createDevMistral(projectPath) {
  const envFile = join(projectPath, '.env');
  /** env first, then the repo's .env — same lookup as AUTH_SECRET in dev-editor.js. */
  const fromEnv = (key) => {
    if (process.env[key]) return process.env[key].trim();
    if (!existsSync(envFile)) return '';
    const line = readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '') : '';
  };
  // Tried in order. Codestral first: it is Mistral's code model (these prompts are
  // mostly source files) with a very large context and, on the current key, its
  // own quota — mistral-large is refused by the plan and small/medium are
  // rate-limited by the app's translator sharing the key. The app's own
  // MISTRAL_MODEL is the last resort. DEV_MISTRAL_MODEL overrides the head.
  const models = () => [...new Set([fromEnv('DEV_MISTRAL_MODEL'), 'codestral-latest', fromEnv('MISTRAL_MODEL') || 'mistral-small-latest'].filter(Boolean))];
  const model = () => models()[0];
  const allowed = () => fromEnv('DEV_MISTRAL_ALLOWED_EMAILS').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  const read = (rel) => {
    const full = join(projectPath, rel);
    return existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : null;
  };

  /** `./pages/FinancesPage` relative to `fromDir` → repo-relative file that exists, or null. */
  const resolveModule = (fromDir, spec) => {
    const base = join(fromDir, spec).replace(/\\/g, '/');
    for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) {
      if (existsSync(join(projectPath, base + ext))) return base + ext;
    }
    return null;
  };

  /** name → file for every lazy() and named import in a source file. */
  const importMap = (source, fromDir) => {
    const map = new Map();
    for (const m of source.matchAll(/const (\w+) = lazy\(\(\) => import\('(\.[^']+)'\)/g)) {
      const f = resolveModule(fromDir, m[2]);
      if (f) map.set(m[1], f);
    }
    for (const m of source.matchAll(/import \{([^}]+)\} from '(\.[^']+)'/g)) {
      const f = resolveModule(fromDir, m[2]);
      if (!f) continue;
      for (const name of m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean)) map.set(name, f);
    }
    return map;
  };

  /** Route table parsed from App.tsx: dashboard children are the paths without a leading slash. */
  const routes = () => {
    const src = read('apps/web/src/App.tsx') || '';
    const list = [];
    for (const m of src.matchAll(/<Route\s+path="([^"]+)"\s+element=\{([\s\S]*?)\}\s*\/>/g)) {
      const path = m[1].startsWith('/') ? m[1] : `/dashboard/${m[1]}`;
      list.push({ path, element: m[2] });
    }
    const index = src.match(/<Route\s+index\s+element=\{([\s\S]*?)\}\s*\/>/);
    if (index) list.push({ path: '/dashboard', element: index[1] });
    return { list, imports: importMap(src, 'apps/web/src'), appSource: src };
  };

  /**
   * A route element is often a small wrapper function declared in App.tsx
   * (`LoginRoute`, `InternshipsRoute`, `ExamsRoute`) that picks the real page.
   * Look one level inside it for the imported page components it renders.
   */
  const pagesInsideWrapper = (name, appSource, imports) => {
    const start = appSource.search(new RegExp(`function ${name}\\s*\\(`));
    if (start < 0) return [];
    const rest = appSource.slice(start);
    const end = rest.search(/\n}\n/);
    const body = end > 0 ? rest.slice(0, end) : rest.slice(0, 4000);
    return [...body.matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]).filter((t) => imports.has(t));
  };

  const matches = (pattern, pathname) => {
    const a = pattern.replace(/\/+$/, '').split('/');
    const b = pathname.replace(/\/+$/, '').split('/');
    if (pattern.endsWith('/*')) return b.length >= a.length - 1 && a.slice(0, -1).every((s, i) => s.startsWith(':') || s === b[i]);
    return a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]);
  };

  /** Resolve a URL to { route, pageFile, pageName, tab, tabComponent, tabFile, redirectedTo }. */
  const resolvePage = (pathname, search) => {
    const { list, imports, appSource } = routes();
    let path = pathname;
    let query = new URLSearchParams(search || '');
    let redirectedTo = null;
    let route = null;
    for (let hop = 0; hop < 2; hop++) {
      route = list.find((r) => matches(r.path, path)) || null;
      const nav = route?.element.match(/<Navigate\s+to=["{`]+([^"}`]+)/);
      if (!nav || nav[1].includes('$')) break;
      const [p, q] = nav[1].split('?');
      path = p;
      if (q) query = new URLSearchParams(q);
      redirectedTo = nav[1];
    }
    if (!route) return { route: null };
    const tags = [...route.element.matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]).filter((t) => !WRAPPERS.has(t));
    let pageName = [...tags].reverse().find((t) => imports.has(t)) || null;
    let wrapper = null;
    let wrapperPages = [];
    if (!pageName && tags.length) {
      wrapper = tags[tags.length - 1];
      wrapperPages = [...new Set(pagesInsideWrapper(wrapper, appSource, imports))];
      pageName = wrapperPages[wrapperPages.length - 1] || null;
    }
    const pageFile = pageName ? imports.get(pageName) || null : null;

    const wrapperFiles = wrapperPages.map((n) => ({ name: n, file: imports.get(n) || null }));
    const out = { route: route.path, redirectedTo, wrapper, wrapperFiles, pageName, pageFile, tab: null, tabComponent: null, tabFile: null };
    const tab = query.get('tab');
    if (pageFile && tab && /^[a-z0-9-]{1,40}$/.test(tab)) {
      out.tab = tab;
      const src = read(pageFile) || '';
      const esc = tab.replace(/-/g, '\\-');
      const hit = src.match(new RegExp(`tab === '${esc}' && <(\\w+)`));
      if (hit) {
        out.tabComponent = hit[1];
        const dir = pageFile.slice(0, pageFile.lastIndexOf('/'));
        out.tabFile = importMap(src, dir).get(hit[1]) || null; // null = defined inside the page file itself
      }
      const label = src.match(new RegExp(`key: '${esc}', label: '([^']+)'`));
      if (label) out.tabLabel = label[1];
    }
    return out;
  };

  const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}\n… [truncated at ${max} chars]` : text);

  /** NAVIGATION.md feature blocks that name the page (or tab) file, plus the 60-second tour. */
  const navigationExcerpt = (files) => {
    const nav = read('NAVIGATION.md');
    if (!nav) return '';
    const names = files.filter(Boolean).map((f) => f.split('/').pop());
    const blocks = nav.split(/\n(?=#### )/);
    const hits = blocks.filter((b) => names.some((n) => b.includes(n))).slice(0, 3);
    const tour = nav.split('## Part 2')[0];
    return [clip(tour, 6000), ...hits].join('\n\n');
  };

  /** CLAUDE.md lines mentioning the page/tab file or the route, each with one line of context. */
  const claudeExcerpt = (files, route) => {
    const doc = read('CLAUDE.md');
    if (!doc) return '';
    const needles = [...files.filter(Boolean).map((f) => f.split('/').pop().replace(/\.tsx?$/, '')), route].filter(Boolean);
    const lines = doc.split('\n');
    const picked = new Set();
    lines.forEach((l, i) => { if (needles.some((n) => l.includes(n))) [i - 1, i, i + 1].forEach((j) => j >= 0 && j < lines.length && picked.add(j)); });
    return clip([...picked].sort((a, b) => a - b).map((i) => lines[i]).join('\n'), CLAUDE_EXCERPT_CHARS);
  };

  const buildSystemPrompt = (page, grounding) => {
    const parts = [
      `You are Mistral, embedded in the DEV stack of EduScola (a multi-tenant school-management ERP) and talking to the DEVELOPER of this codebase — not an end user.`,
      `Answer whatever they ask: the product, the codebase, architecture, engineering. When they ask about "this page", "this module" or "this tab", use the GROUNDING below: it was resolved from the URL they are on. When they ask about the navbar, sidebar, header, or app shell — that's the SHELL SOURCE section below (apps/web/src/shell/AppShell.tsx), the same on every page.`,
      `For a "what is the purpose of this page/module" question, cover: who uses it (roles), what they accomplish there, the main sections/tabs and actions, and — briefly — which files implement it and how data flows (page → apps/web/src/api.ts → gateway controller → plugin). Cite file paths.`,
      `Rules: rely on the grounding and say plainly when it does not cover something; never invent files, routes, buttons or behaviour. Reply in the language of the question. Be concise: short paragraphs or bullets.`,
      '',
      `=== CURRENT PAGE ===`,
      `URL: ${page.path}${page.search || ''}`,
      grounding.route
        ? [
            `Matched route: ${grounding.route}${grounding.redirectedTo ? ` (redirects to ${grounding.redirectedTo})` : ''}`,
            `Page component: ${grounding.pageName ?? 'unknown'}${grounding.pageFile ? ` — ${grounding.pageFile}` : ''}${grounding.wrapper ? ` (the route renders the ${grounding.wrapper} wrapper in apps/web/src/App.tsx, which picks one of: ${grounding.wrapperFiles.map((w) => `${w.name} (${w.file})`).join(', ')} — typically by role; every candidate's source is included below)` : ''}`,
            grounding.tab ? `Active tab: ${grounding.tab}${grounding.tabLabel ? ` ("${grounding.tabLabel}")` : ''}${grounding.tabComponent ? ` → renders ${grounding.tabComponent}${grounding.tabFile ? ` (${grounding.tabFile})` : ' (defined inside the page file)'}` : ''}` : null,
          ].filter(Boolean).join('\n')
        : 'No route in App.tsx matches this URL.',
    ];
    const pageSrc = grounding.pageFile ? read(grounding.pageFile) : null;
    if (pageSrc) parts.push('', `=== PAGE SOURCE: ${grounding.pageFile} ===`, clip(pageSrc, PAGE_SOURCE_CHARS));
    for (const w of grounding.wrapperFiles || []) {
      if (!w.file || w.file === grounding.pageFile) continue;
      const alt = read(w.file);
      if (alt) parts.push('', `=== ALTERNATIVE PAGE SOURCE (same route, other roles): ${w.file} ===`, clip(alt, TAB_SOURCE_CHARS));
    }
    const tabSrc = grounding.tabFile && grounding.tabFile !== grounding.pageFile ? read(grounding.tabFile) : null;
    if (tabSrc) parts.push('', `=== TAB SOURCE: ${grounding.tabFile} ===`, clip(tabSrc, TAB_SOURCE_CHARS));
    const shellSrc = read(SHELL_FILE);
    if (shellSrc) parts.push('', `=== SHELL SOURCE (navbar/sidebar/header, wraps every dashboard page): ${SHELL_FILE} ===`, clip(shellSrc, SHELL_SOURCE_CHARS));
    const files = [grounding.pageFile, grounding.tabFile, SHELL_FILE, ...(grounding.wrapperFiles || []).map((w) => w.file)];
    const nav = navigationExcerpt(files);
    if (nav) parts.push('', '=== NAVIGATION.md (repo map, excerpts) ===', nav);
    const claude = claudeExcerpt(files, grounding.route);
    if (claude) parts.push('', '=== CLAUDE.md (design notes that mention this page) ===', claude);
    return parts.join('\n');
  };

  const sanitizeMessages = (raw) => {
    if (!Array.isArray(raw)) return null;
    const msgs = raw
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-MAX_MESSAGES)
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
    return msgs.length && msgs[msgs.length - 1].role === 'user' ? msgs : null;
  };

  /** Returns true when it handled the request. `who` is the verified Admin claims. */
  return async function handle(req, res, path, who, { json, readBody }) {
    if (!path.startsWith('/api/mistral/')) return false;

    const list = allowed();
    if (list.length && !list.includes(String(who.email || '').toLowerCase())) {
      json(res, 403, { error: 'This Mistral panel is limited to DEV_MISTRAL_ALLOWED_EMAILS.' });
      return true;
    }

    if (req.method === 'GET' && path === '/api/mistral/status') {
      json(res, 200, { configured: Boolean(fromEnv('MISTRAL_API_KEY')), model: model() });
      return true;
    }

    if (req.method === 'POST' && path === '/api/mistral/chat') {
      const key = fromEnv('MISTRAL_API_KEY');
      if (!key) {
        json(res, 503, { error: 'MISTRAL_API_KEY is not set (env or .env).' });
        return true;
      }
      let body;
      try {
        body = JSON.parse(await readBody(req, 256 * 1024));
      } catch {
        json(res, 400, { error: 'invalid JSON body' });
        return true;
      }
      const messages = sanitizeMessages(body?.messages);
      const pagePath = typeof body?.page?.path === 'string' ? body.page.path : '';
      const search = typeof body?.page?.search === 'string' ? body.page.search.slice(0, 300) : '';
      if (!messages) {
        json(res, 400, { error: 'messages must end with a non-empty user message' });
        return true;
      }
      if (!/^\/[A-Za-z0-9/_:.~-]{0,300}$/.test(pagePath)) {
        json(res, 400, { error: 'page.path must be a root-relative app path' });
        return true;
      }

      const grounding = resolvePage(pagePath, search);
      const system = buildSystemPrompt({ path: pagePath, search }, grounding);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      const failures = [];
      try {
        // Fall through the chain on "not in your plan" (401/403/404) and on rate
        // limits (429): the key is shared with the app's live translator, and a
        // plan can lack a model outright — one refusal should not end the answer.
        for (const candidate of models()) {
          const r = await fetch(MISTRAL_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: candidate, temperature: 0.3, messages: [{ role: 'system', content: system }, ...messages] }),
            signal: ctrl.signal,
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok) {
            failures.push(`${candidate}: ${r.status} ${data?.message || data?.detail || ''}`.trim());
            if ([401, 403, 404, 429].includes(r.status)) continue;
            break;
          }
          const answer = data?.choices?.[0]?.message?.content;
          json(res, 200, {
            answer: typeof answer === 'string' ? answer : '',
            model: data?.model || candidate,
            grounding: { route: grounding.route, redirectedTo: grounding.redirectedTo ?? null, page: grounding.pageFile ?? null, tab: grounding.tab ?? null, tabFile: grounding.tabFile ?? null },
          });
          return true;
        }
        json(res, 502, { error: `Mistral refused every model — ${failures.join(' | ')}`.slice(0, 600) });
      } catch (err) {
        json(res, 504, { error: err?.name === 'AbortError' ? 'Mistral did not answer in time.' : `Mistral request failed: ${err?.message || err}` });
      } finally {
        clearTimeout(timer);
      }
      return true;
    }

    json(res, 404, { error: 'not found' });
    return true;
  };
}
