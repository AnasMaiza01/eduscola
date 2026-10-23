# Translations (apps/web)

One system for the whole web app — the dashboard and the public site. Static, reviewed catalogues;
`t()` at render time; no machine translation, no DOM rewriting, no page reload.

| File | Role |
|---|---|
| `config.ts` | Supported languages, default (`fr`), source (`en`), direction, `Intl` locale, the one stored preference (`localStorage['eduscola.lang']`). |
| `runtime.ts` | The store: `changeLanguage()`, bundle loading, `translate` / `plural` / `msg`, `Intl` formatters. Framework-free, unit-tested. |
| `../i18n.tsx` | React binding: `useI18n()`, `LanguageSwitcher`, `renderRich()`. |
| `locales/fr/<namespace>.ts` | French, one file per feature namespace. `app.ts` / `site.ts` merge them into lazily loaded bundles. |
| `locales/ar/*.ts` | Arabic (public site only, behind `VITE_LANG_AR`, partial until natively reviewed). |
| `locales/keys.ts` | `TranslationKey` — derived from the French catalogues, so an untranslated key does not compile. |
| `scripts/i18n-namespaces.mjs` | Which source file uses which namespace / bundle. |
| `scripts/check-i18n.mjs` | The gate: `npm run i18n:check`. |

## Keys

A key is the **English interface text, exactly as displayed** (one line, single spaces):

```tsx
const { t, plural, rich, formatDate, formatNumber, formatCurrency } = useI18n();

<h1>{t('Students')}</h1>
<p>{t('Showing {shown} of {total}', { shown, total })}</p>             // never concatenate fragments
<p>{plural(n, { one: '{count} student', other: '{count} students' })}</p> // the TARGET language picks the form
<p>{rich('Read the <terms>terms</terms> first.', { terms: (c) => <Link to="/cgu">{c}</Link> })}</p>
<td>{formatDate(row.date)}</td>  <td>{formatCurrency(amount)}</td>
```

* One sentence = one key. Words around a link or a bold name go through `rich()` with `<tag>…</tag>`
  slots; values go in `{placeholders}`. Never `t(a) + ' ' + t(b)`, never ``t(`…${x}`)``.
* The same English with two meanings gets a **context**: `t('gender::Not specified')` /
  `t('nationality::Not specified')` (« Non renseigné » / « Non renseignée »). The prefix is never shown.
* Text held in a table is marked with `msg()` and translated where it is rendered:
  ```ts
  const TABS = [{ key: 'overview', label: msg('Overview') }];   // label: TranslationKey
  {TABS.map((tb) => <Tab>{t(tb.label)}</Tab>)}
  ```
* Outside a component (api.ts, a util), use `translate(key, params)` from `i18n/runtime`.

## Interface text vs. data — the rule that matters

Translate only text **the code wrote**. Never pass to `t()`:
names (students, teachers, parents), course / module / programme / class titles, marks, comments,
anything a user typed, anything an API returned (including server error messages), tenant branding.
Those render as stored, in every language, and are sent back to the API unchanged.

A **known enum** (a status, a role, a kind) is translated through an explicit table, and an
unknown value shows as-is:

```ts
const STATUS_LABEL: Record<string, TranslationKey> = { active: msg('Active'), suspended: msg('Suspended') };
{STATUS_LABEL[s.status] ? t(STATUS_LABEL[s.status]) : s.status}
```

Text on screen that is not interface text but is written literally in the code (an example
e-mail, a product name) goes on an element marked `translate="no"`. Any other exception:
`// i18n-ignore: <reason>` on the line or the line above.

## Adding or changing text

1. Write the English in the code (`t('New label')`).
2. Add the French to the namespace of that file (`scripts/i18n-namespaces.mjs` says which):
   `'New label': 'Nouveau libellé',`. The build does not compile until you do.
3. `npm run i18n:check` — must pass (missing keys, hardcoded text, placeholders, conflicts, bundles).

Changing English copy changes the key: update the French entry's key with it.

French conventions: *étudiant* (never *élève*), *filière* (programme, dashboard), *matière* (course),
*enseignant*, *séance*, *année universitaire*; « guillemets »; a space before `?` `!` `:` `;`.
Public-site copy is validated wording (§12 of the cahier des charges) — do not paraphrase it.

## Adding a language

Add it to `LANGUAGES` in `config.ts` (with its `dir` and surfaces), create `locales/<lang>/`
namespace files and their loaders in `runtime.ts`. A right-to-left language works through
`dir="rtl"` on `<html>` (set by the runtime) and Tailwind's logical utilities
(`ms-`/`me-`/`ps-`/`pe-`/`start-`/`end-`/`text-start`) — not `ml-`/`left-`/`text-left`.
