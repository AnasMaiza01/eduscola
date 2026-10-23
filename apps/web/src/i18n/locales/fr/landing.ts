/**
 * French — `landing` namespace (marketing bundle): the public home page. Keys are the English
 * interface text exactly as written in the source. Public-site copy is VALIDATED wording
 * (cahier des charges §12): see the note at the top of ./marketing.ts.
 */
const landing = {
  // <head> description — the French is the page's original (it used to be written in French in the source).
  'EduScola is a SaaS educational ERP that centralises student administration, teaching, online learning, quality, competencies and decision support. Each institution has a fully isolated environment, its own visual identity and its own dedicated subdomain.':
    'EduScola est un ERP éducatif SaaS qui centralise la scolarité, la pédagogie, l’enseignement en ligne, la qualité, les compétences et l’aide à la décision. Chaque établissement dispose d’un environnement totalement isolé, de sa propre identité visuelle et de son sous-domaine dédié.',
  // Hero title: joins the validated fragments «Pilotez votre établissement avec» + «une plateforme éducative unifiée».
  'Run your institution on <accent>one unified educational platform</accent>':
    'Pilotez votre établissement avec <accent>une plateforme éducative unifiée</accent>',
  'Explore our programs': 'Découvrez nos programmes',
  'View all programs': 'Voir tous les programmes',
  'From our blog': 'Sur notre blog',
  // Joins the validated fragment «En savoir plus sur».
  'Learn more about <link>Neivos Groupe</link>.': 'En savoir plus sur <link>Neivos Groupe</link>.',
  FAQ: 'FAQ',
  // From the validated «Visite guidée de la plateforme :».
  'Guided walkthrough of the platform: {length}': 'Visite guidée de la plateforme : {length}',
  // Joins the validated «Résultat recherché :» + «une gestion centralisée…».
  '<strong>Intended outcome:</strong> management centralised in one place, and a clearer view of what is actually happening in the institution.':
    '<strong>Résultat recherché :</strong> une gestion centralisée en un seul endroit, et une meilleure visibilité sur ce qui se passe réellement dans l’établissement.',
} satisfies Record<string, string>;

export default landing;
