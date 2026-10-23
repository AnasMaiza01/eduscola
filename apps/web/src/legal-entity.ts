/**
 * Identity of the site's publisher, for the legal pages (/mentions-legales and
 * /confidentialite — cahier des charges §11).
 *
 * ────────────────────────────────────────────────────────────────────────────
 *  ⚠  THE `null` ENTRIES BELOW MUST BE FILLED IN BY NEIVOS BEFORE THE SITE IS
 *     PUBLISHED. They are null, not invented.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * A legal notice exists so a visitor can identify and reach a real, registered
 * company. A plausible-looking but fabricated share capital or trade-register
 * number does not merely fail to help — it is a false statement about a real
 * business, published under that business's own name. The rest of this codebase
 * has already had one round of invented content removed for exactly this reason.
 *
 * So every value here is either something verifiable from the deployment itself
 * or `null`. A `null` renders a visible "à compléter" marker on the page: it
 * looks unfinished, because it IS unfinished, and an unfinished notice is a far
 * smaller problem than a confident lie. Fill them in and the marker disappears.
 *
 * Filling this in requires no code change beyond this file — both legal pages
 * read every field from here.
 */

export interface HostingProvider {
  name: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
}

export interface LegalEntity {
  /** Trading name of the publisher. */
  companyName: string;
  /** SARL / SA / SUARL … */
  legalForm: string | null;
  /** Share capital, with its currency (e.g. "50 000 TND"). */
  capital: string | null;
  /** Trade-register / RNE identifier. */
  registration: string | null;
  /** VAT / matricule fiscal. */
  vatNumber: string | null;
  /** Registered office, as a single displayable line. */
  address: string | null;
  /** Published contact address — verifiable: it is the one the site already uses. */
  email: string;
  /** Published telephone number. */
  phone: string | null;
  /** Directeur de la publication (a named person, per §11). */
  publicationDirector: string | null;
  /** Who physically hosts the site. */
  host: HostingProvider;
}

/**
 * Read one legal value from the build environment.
 *
 * These come from `VITE_LEGAL_*` variables rather than being edited into this
 * file, so supplying them is a configuration change and a redeploy — no
 * TypeScript edit, no pull request, and no developer needed to publish a
 * corrected trade-register number. See NEIVOS-INFORMATIONS-REQUISES.md for the
 * exact list and .env.example for the block to copy.
 *
 * An unset or blank variable stays `null`, which is what makes the page render
 * a visible `[à compléter]` instead of an empty line. That is deliberate: a
 * legal notice with a silently missing field looks complete and is not.
 */
function env(name: string): string | null {
  const v = (import.meta.env[`VITE_LEGAL_${name}` as keyof ImportMetaEnv] as string | undefined)?.trim();
  return v ? v : null;
}

export const LEGAL: LegalEntity = {
  // Defaults to the known trading name; overridable like everything else.
  companyName: env('COMPANY_NAME') ?? 'Neivos Groupe',
  legalForm: env('LEGAL_FORM'),
  capital: env('CAPITAL'),
  registration: env('REGISTRATION'),
  vatNumber: env('VAT'),
  address: env('ADDRESS'),
  // Verifiable: this is the address the contact page and the footer already
  // publish (CONTACT_EMAIL in ContactSection.tsx).
  email: env('EMAIL') ?? 'contact@eduscola.net',
  phone: env('PHONE'),
  publicationDirector: env('PUBLICATION_DIRECTOR'),
  host: {
    name: env('HOST_NAME'),
    address: env('HOST_ADDRESS'),
    phone: env('HOST_PHONE'),
    website: env('HOST_WEBSITE'),
  },
};

/** Rendered wherever a required legal value has not been supplied yet. */
export const TO_BE_PROVIDED = '[à compléter]';

/** A field's value, or the visible placeholder when it has not been supplied. */
export function legalValue(v: string | null | undefined): string {
  return v && v.trim() !== '' ? v : TO_BE_PROVIDED;
}

/**
 * The §11 fields, with the environment variable that supplies each one. Exported
 * so the missing ones can be listed — on the page, in the recette gate, and in
 * the intake document — from a single definition rather than three drifting copies.
 *
 * The labels are FRENCH on purpose (`i18n-ignore` on each line): they name the fields of the
 * legal notice, which is published in French in every interface language (see
 * LegalNoticePage.tsx), and the intake document Neivos fills in is French too.
 */
export const REQUIRED_LEGAL_FIELDS: { key: string; envVar: string; label: string; value: string | null }[] = [
  { key: 'legalForm', envVar: 'VITE_LEGAL_LEGAL_FORM', label: 'Forme juridique', value: LEGAL.legalForm }, // i18n-ignore
  { key: 'capital', envVar: 'VITE_LEGAL_CAPITAL', label: 'Capital social', value: LEGAL.capital }, // i18n-ignore
  { key: 'registration', envVar: 'VITE_LEGAL_REGISTRATION', label: 'Immatriculation (RNE / registre du commerce)', value: LEGAL.registration }, // i18n-ignore
  { key: 'vatNumber', envVar: 'VITE_LEGAL_VAT', label: 'Identifiant fiscal / TVA', value: LEGAL.vatNumber }, // i18n-ignore
  { key: 'address', envVar: 'VITE_LEGAL_ADDRESS', label: 'Siège social', value: LEGAL.address }, // i18n-ignore
  { key: 'phone', envVar: 'VITE_LEGAL_PHONE', label: 'Téléphone', value: LEGAL.phone }, // i18n-ignore
  { key: 'publicationDirector', envVar: 'VITE_LEGAL_PUBLICATION_DIRECTOR', label: 'Directeur de la publication', value: LEGAL.publicationDirector }, // i18n-ignore
  { key: 'hostName', envVar: 'VITE_LEGAL_HOST_NAME', label: 'Hébergeur : dénomination', value: LEGAL.host.name }, // i18n-ignore
  { key: 'hostAddress', envVar: 'VITE_LEGAL_HOST_ADDRESS', label: 'Hébergeur : adresse', value: LEGAL.host.address }, // i18n-ignore
];

/** The §11 fields still missing. Empty means the legal notice is complete. */
export function missingLegalFields(): typeof REQUIRED_LEGAL_FIELDS {
  return REQUIRED_LEGAL_FIELDS.filter((f) => f.value === null || f.value.trim() === '');
}

/** True when every field required by §11 has been supplied. Drives the banner. */
export function legalComplete(): boolean {
  return missingLegalFields().length === 0;
}
