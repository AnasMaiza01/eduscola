import { Catalogue } from './marketing-locale';

/**
 * Arabic for the public site (cahier des charges §12: «l'arabe, avec affichage
 * de droite à gauche»).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  ⚠  ARABIC IS NOT OFFERED TO VISITORS YET, AND THAT IS DELIBERATE.
 * ─────────────────────────────────────────────────────────────────────────────
 * What §12 requires today is that «l'architecture devra permettre l'ajout
 * ultérieur de l'arabe, avec affichage de droite à gauche» — the architecture
 * must PERMIT it. That part is done and is genuinely exercised: the catalogue
 * mechanism, the `dir="rtl"` switch, the RTL-safe layout and the per-language
 * SEO metadata all work, and setting VITE_LANG_AR=true turns Arabic on.
 *
 * What is NOT done is the copy. This file covers the shell — navigation, the
 * calls to action, page titles — and nothing else. Publishing a page whose body
 * is English under an Arabic switch would fail the same section's rule that no
 * unvalidated translation may be published, so the switcher hides a locale below
 * the coverage threshold rather than showing a broken mixture.
 *
 * The remaining work is a translation and review job for a native Arabic
 * speaker, not an engineering one. Nothing in the code needs to change: add the
 * entries here, and the language appears.
 */
export const AR: Catalogue = {
  // ── navigation and calls to action ────────────────────────────────────────
  Home: 'الرئيسية',
  Solution: 'الحل',
  Modules: 'الوحدات',
  Offers: 'العروض',
  Resources: 'الموارد',
  Contact: 'اتصل بنا',
  Programs: 'البرامج',
  Blog: 'المدونة',
  'Sign in': 'تسجيل الدخول',
  'Request a demonstration': 'طلب عرض توضيحي',
  'Request a proposal': 'طلب عرض سعر',
  'Contact us': 'اتصل بنا',
  'About Neivos': 'عن نيفوس',
  Explore: 'استكشف',
  'Get started': 'ابدأ',
  Legal: 'إشعارات قانونية',

  // ── page titles ───────────────────────────────────────────────────────────
  'One system for the whole institution': 'نظام واحد للمؤسسة بأكملها',
  'Offers and commercial model': 'العروض والنموذج التجاري',
  'Migration and integration': 'الترحيل والتكامل',
  'Partners and references': 'الشركاء والمراجع',
  'Guides, articles and case studies': 'أدلة ومقالات ودراسات حالة',
  'Educational intelligence, quality and competencies': 'الذكاء التربوي والجودة والكفاءات',
  'Get in touch': 'تواصل معنا',

  // ── the most common form labels ───────────────────────────────────────────
  Name: 'الاسم',
  Email: 'البريد الإلكتروني',
  Phone: 'الهاتف',
  Message: 'الرسالة',
  Country: 'البلد',
};
