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
 */

export const ORG_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: 'university', label: 'University' },
  { value: 'faculty', label: 'Faculty' },
  { value: 'school', label: 'School' },
  { value: 'training_center', label: 'Training Center' },
  { value: 'institute', label: 'Institute' },
  { value: 'college', label: 'College' },
  { value: 'language_school', label: 'Language School' },
  { value: 'online_academy', label: 'Online Academy' },
  { value: 'research_center', label: 'Research Center' },
  { value: 'other', label: 'Other' },
];

// Mirrors REGISTRATION_LANGUAGES in @eduscola/contracts — English + French only.
export const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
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
 * still submits correctly — the value posted is always the alpha-2 code.
 */
export function countryOptions(locale = 'en'): { value: string; label: string }[] {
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
