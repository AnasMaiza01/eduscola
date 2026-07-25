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

export const LEGAL: LegalEntity = {
  companyName: 'Neivos Groupe',
  legalForm: null,
  capital: null,
  registration: null,
  vatNumber: null,
  address: null,
  // Verifiable: this is the address the contact page and the footer already
  // publish (CONTACT_EMAIL in ContactSection.tsx).
  email: 'contact@neivos-education.fr',
  phone: null,
  publicationDirector: null,
  host: { name: null, address: null, phone: null, website: null },
};

/** Rendered wherever a required legal value has not been supplied yet. */
export const TO_BE_PROVIDED = '[à compléter]';

/** A field's value, or the visible placeholder when it has not been supplied. */
export function legalValue(v: string | null | undefined): string {
  return v && v.trim() !== '' ? v : TO_BE_PROVIDED;
}

/** True when every field required by §11 has been supplied. Drives the banner. */
export function legalComplete(): boolean {
  const required: (string | null)[] = [
    LEGAL.legalForm,
    LEGAL.capital,
    LEGAL.registration,
    LEGAL.vatNumber,
    LEGAL.address,
    LEGAL.phone,
    LEGAL.publicationDirector,
    LEGAL.host.name,
    LEGAL.host.address,
  ];
  return required.every((v) => v !== null && v.trim() !== '');
}
