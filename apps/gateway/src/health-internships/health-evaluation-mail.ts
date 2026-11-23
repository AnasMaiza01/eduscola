const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The mail that carries a hospital supervisor's evaluation link. French: it is
 * addressed to hospital staff of the school's own country, who have no account
 * and therefore no language preference to read.
 */
export function healthEvaluationLinkMail(input: {
  url: string;
  supervisorName: string | null;
  studentName: string | null;
  hospitalName: string | null;
  departmentName: string | null;
  expiresAt: string;
}): { subject: string; text: string; html: string } {
  const student = input.studentName ?? 'un stagiaire';
  const place = [input.hospitalName, input.departmentName].filter(Boolean).join(' — ');
  const until = new Date(input.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const greeting = input.supervisorName ? `Bonjour ${input.supervisorName},` : 'Bonjour,';
  const lines = [
    greeting,
    `Vous êtes invité(e) à remplir le carnet d’évaluation de ${student}${place ? `, en stage dans votre établissement (${place})` : ''}.`,
    'Le lien ci-dessous ouvre la grille d’évaluation. Aucun compte n’est nécessaire.',
    input.url,
    `Ce lien est personnel, valable jusqu’au ${until}, et l’évaluation ne peut être envoyée qu’une seule fois.`,
  ];
  return {
    subject: `Carnet d’évaluation de stage — ${student}`,
    text: lines.join('\n\n'),
    html: lines.map((line) => line === input.url
      ? `<p><a href="${escapeHtml(line)}">Remplir le carnet d’évaluation</a></p>`
      : `<p>${escapeHtml(line)}</p>`).join(''),
  };
}
