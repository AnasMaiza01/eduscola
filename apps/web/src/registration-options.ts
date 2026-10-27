/**
 * Dropdown data for the registration wizard.
 *
 * Mirrors ORG_TYPES / REGISTRATION_LANGUAGES / ISO_COUNTRY_CODES in
 * @eduscola/contracts (kept in sync manually; the web app doesn't import the
 * contracts package — same arrangement as MANAGEABLE_FEATURES in api.ts). The
 * server re-validates every one of these, so a drifted copy here shows up as a
 * 400, never as bad data.
 *
 * There is deliberately no role list: registering creates an organization, and
 * its creator is always its Admin.
 *
 * Labels and messages are i18n keys (`msg()`): translate them where they are rendered.
 */
import { msg, type TranslationKey } from './i18n';
import { getLanguage, intlLocaleOf } from './i18n/runtime';

/**
 * Slugify an org name into a school code, in the form people see and type: lowercase letters, digits and
 * hyphens ("iteam-university"). The server converts it to the internal id. Shared by the public registration wizard and the in-app "create another
 * organisation" modal — two entry points to the same provisioning, so they must
 * propose the same code for the same name.
 */
export function toCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^([0-9])/, 'org-$1')
    .slice(0, 40);
}

/** The hyphen form of TENANT_CODE_RE + the 2..40 length bounds in @eduscola/contracts (which also accept underscores and convert them). */
const CODE_RE = /^[a-z][a-z0-9-]*$/;

/** Whatever a person types for a school code → the one form we show and send (lowercase, hyphens). */
export function typedCode(v: string): string {
  return v.toLowerCase().replace(/_/g, '-');
}

/** Client-side echo of the server's code rules — null when the code is valid (a key: render it with `t()`). */
export function codeError(code: string): TranslationKey | null {
  if (!code) return msg('An organization code is required.');
  if (code.length < 2) return msg('Too short — use at least 2 characters.');
  if (code.length > 40) return msg('Too long — use at most 40 characters.');
  if (!CODE_RE.test(code)) return msg('Lowercase letters, digits and hyphens only, starting with a letter.');
  // The code is also the hostname label; a trailing hyphen is not a valid hostname.
  if (code.endsWith('-')) return msg('The code must not end with a hyphen.');
  return null;
}

export const ORG_TYPE_OPTIONS: { value: string; label: TranslationKey }[] = [
  { value: 'university', label: msg('University') },
  { value: 'faculty', label: msg('Faculty') },
  { value: 'school', label: msg('School') },
  { value: 'training_center', label: msg('Training Center') },
  { value: 'institute', label: msg('Institute') },
  { value: 'college', label: msg('College') },
  { value: 'language_school', label: msg('Language School') },
  { value: 'online_academy', label: msg('Online Academy') },
  { value: 'research_center', label: msg('Research Center') },
  { value: 'other', label: msg('Other') },
];

// Mirrors REGISTRATION_LANGUAGES in @eduscola/contracts — English + French only.
export const LANGUAGE_OPTIONS: { value: string; label: TranslationKey }[] = [
  { value: 'en', label: msg('English') },
  { value: 'fr', label: msg('French') },
];

/** ISO 3166-1 alpha-2. Packed to keep this a single source line — see contracts. */
const COUNTRY_CODES: string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO ' +
  'FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE ' +
  'JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
  'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW ' +
  'PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM ' +
  'TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

/**
 * Country codes paired with display names, sorted by name.
 *
 * Names come from Intl.DisplayNames so they arrive already localized and we
 * don't ship 249 hand-written English strings. Where ICU has no name for a code
 * (or DisplayNames is unavailable at all) we fall back to the bare code, which
 * still submits correctly — the value posted is always the alpha-2 code. With
 * no `locale`, the names follow the interface language.
 */
export function countryOptions(locale: string = intlLocaleOf(getLanguage())): { value: string; label: string }[] {
  let display: Intl.DisplayNames | null = null;
  try {
    display = new Intl.DisplayNames([locale], { type: 'region' });
  } catch {
    display = null;
  }
  return COUNTRY_CODES.map((code) => ({
    value: code,
    label: (() => {
      try {
        return display?.of(code) ?? code;
      } catch {
        return code;
      }
    })(),
  })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

/**
 * Every IANA timezone the browser knows, with the user's own first.
 *
 * `Intl.supportedValuesOf` is unavailable in older engines, so fall back to a
 * short list built around the detected zone rather than showing an empty select.
 */
export function timezoneOptions(): string[] {
  const detected = detectTimezone();
  let all: string[] = [];
  try {
    all = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    all = [];
  }
  if (all.length === 0) all = [detected, 'UTC', 'Europe/Paris', 'Europe/London', 'America/New_York'];
  const rest = all.filter((z) => z !== detected).sort();
  return [detected, ...rest];
}

export function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
