/* eslint-disable no-console */
/**
 * Relevé de notes by session + progression status (2026-12-03). Pure rules — no stack needed:
 * `releve-session.ts` (what each session's relevé prints, which fields are locked) and the contracts'
 * `deliberationStatus` (a redoublant is not an ajourné). Run: npm run e2e:releve-sessions
 */
import { deliberationStatus, deliberationDecision, engineeringDecision } from '@eduscola/contracts';
import type { MarksGridModule } from '../../gateway/src/documents/marks-grid';
import {
  gridOverallAverage,
  isResitPlaceholder,
  mainSessionGrid,
  modulesNotValidated,
  parseReleveSession,
  releveForSession,
} from '../../gateway/src/documents/releve-session';

let failed = 0;
function check(name: string, ok: boolean): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}`);
  if (!ok) failed += 1;
}
const banner = (t: string) => console.log(`\n── ${t}`);

const subject = (name: string, coefficient: string, average: string, rattrapage: string, final: string) => ({
  subjectName: name, semester: 'S1', coefficient, cc: '', exam: '', average, rattrapage, final,
});
const gridOf = (...subjects: ReturnType<typeof subject>[]): MarksGridModule[] => [
  { moduleName: 'UE1', moduleCoefficient: '', moduleAverage: '', subjects },
];

(async () => {
  banner('Scenario A — passes the main session (no retake mark)');
  {
    const grid = gridOf(subject('Analyse', '3', '12.00', '', '12.00'), subject('Algèbre', '1', '10.00', '', '10.00'));
    const main = await releveForSession(grid, 'principale', null, async () => 'admis');
    check('main relevé: average 11.50, resit empty and locked', main.main === 11.5 && main.resit === '' && main.resitLocked);
    const resit = await releveForSession(grid, 'rattrapage', null, async () => 'admis');
    check('resit relevé of a student who never sat it: resit empty and locked, main average kept', resit.main === 11.5 && resit.resit === '' && resit.resitLocked);
    check('no retake mark printed on either relevé', [main, resit].every((v) => v.grid[0].subjects.every((x) => x.rattrapage === '')));
    check('feedback #729: the « S. de Rattrapage » block — « Rattrapage » AND « Note finale » — is empty on the main relevé', [main, resit].every((v) => v.grid[0].subjects.every((x) => x.rattrapage === '' && x.final === '')));
    check('the general average still reads the « Moyenne » column when « Note finale » is empty', gridOverallAverage(main.grid) === 11.5);
  }

  banner('Scenario B — fails the main session, passes the rattrapage');
  const failMainPassResit = gridOf(subject('Analyse', '3', '8.00', '14.00', '14.00'), subject('Algèbre', '1', '9.00', '', '9.00'));
  {
    let asked = 0;
    const main = await releveForSession(failMainPassResit, 'principale', null, async () => { asked += 1; return 'admis'; });
    check('main-session relevé keeps the main marks only: average 8.25, no retake, resit locked', main.main === 8.25 && main.resit === '' && main.resitLocked && main.grid[0].subjects[0].rattrapage === '' && main.grid[0].subjects[0].final === '');
    check('main-session relevé does not even ask for the resit decision', asked === 0);
    const resit = await releveForSession(failMainPassResit, 'rattrapage', null, async () => 'admis');
    check('resit relevé (admitted): resit average 12.75 = the grid\'s final marks, main average also printed (8.25)', resit.resit === 12.75 && resit.main === 8.25 && !resit.resitLocked);
    check('resit relevé (admitted): the retake mark is printed', resit.grid[0].subjects[0].rattrapage === '14.00' && resit.grid[0].subjects[0].final === '14.00');
    check('the two relevés are independent: building the resit one left the main grid intact', failMainPassResit[0].subjects[0].rattrapage === '14.00' && mainSessionGrid(failMainPassResit)[0].subjects[0].rattrapage === '');
  }

  banner('Scenario C — fails both sessions: resit fields empty and locked');
  {
    const grid = gridOf(subject('Analyse', '3', '6.00', '7.00', '7.00'), subject('Algèbre', '1', '9.00', '', '9.00'));
    const resit = await releveForSession(grid, 'rattrapage', null, async () => 'ajourne');
    check('not admitted after the resit: resit average empty and locked', resit.resit === '' && resit.resitLocked);
    check('not admitted after the resit: no retake mark and no resit-derived « Note finale »', resit.grid[0].subjects[0].rattrapage === '' && resit.grid[0].subjects.every((x) => x.final === ''));
    check('not admitted after the resit: MOY_ANN keeps the main session\'s average (6.75)', resit.main === 6.75);
  }

  banner('« Modules non validés » (NB, feedback #729)');
  {
    const two = (name: string, ...avgs: string[]): MarksGridModule => ({ moduleName: name, moduleCoefficient: '', moduleAverage: '', subjects: avgs.map((a, i) => subject(`${name}-${i}`, '1', a, '', '')) });
    const grid = [two('UE1', '12.00', '8.00'), two('UE2', '9.00', '10.00'), two('UE3', '5.00'), two('UE4', '14.00')];
    check('counts the modules averaging under 10 (UE2 9.50 and UE3 5.00; UE1 10.00 validates)', modulesNotValidated(grid) === 2);
    check('every module validated → 0, printed as « 0 »', modulesNotValidated([two('UE1', '11.00')]) === 0);
    check('no module with a mark → null (the field stays for the office to type)', modulesNotValidated([]) === null && modulesNotValidated([{ moduleName: '', moduleCoefficient: '', moduleAverage: '', subjects: [subject('Libre', '1', '4.00', '', '')] }]) === null);
    check('the resit relevé counts on the resit marks (« Note finale »)', modulesNotValidated(failMainPassResit.map((m) => ({ ...m, moduleName: 'UE1' }))) === 0 && modulesNotValidated(mainSessionGrid(failMainPassResit)) === 1);
  }

  banner('Resit fields: locked placeholders');
  check('MOY_RATT / MOY_RATTRAPAGE / MOYENNE_RATTRAPAGE are the locked ones, whatever the case',
    ['MOY_RATT', 'moy_rattrapage', ' MOYENNE_RATTRAPAGE '].every(isResitPlaceholder));
  check('MOY_ANN and DECISION_JURY are never locked', !isResitPlaceholder('MOY_ANN') && !isResitPlaceholder('DECISION_JURY'));
  check('an empty grid is neither empty-by-rule nor locked (nothing is known)', await releveForSession([], 'rattrapage', 11.2, async () => 'admis').then((v) => v.main === 11.2 && v.resit === null && !v.resitLocked));
  check('session parameter: anything but « rattrapage » is the main session', parseReleveSession('rattrapage') === 'rattrapage' && parseReleveSession(undefined) === 'principale' && parseReleveSession('x') === 'principale');
  check('general average of a grid reads « Note finale » first', gridOverallAverage(failMainPassResit) === 12.75);

  banner('Progression status (rules of 2026-12-03)');
  check('1. passes the principale → Admis', deliberationStatus('admis', false) === 'admis');
  check('2. fails the principale, passes the rattrapage → Admis (the decision that counts the resit is admis)', deliberationStatus('admis', false) === 'admis');
  check('3. fails the principale AND the rattrapage → Redoublant, not Ajourné', deliberationStatus('ajourne', true) === 'redoublant');
  check('fails the principale, resit not sat yet → still Ajourné (sent to the resit)', deliberationStatus('ajourne', false) === 'ajourne' && deliberationStatus('ajourne', undefined) === 'ajourne');
  check('an admitted student never reads Redoublant', deliberationStatus('admis', true) === 'admis');
  check('no decision stays no decision', deliberationStatus(null, true) === null);
  check('the examination result itself is unchanged (it still decides who sits the resit)', deliberationDecision(9) === 'ajourne' && engineeringDecision(11, [6, 12]) === 'ajourne');

  console.log(failed ? `\n${failed} CHECK(S) FAILED ❌` : '\nALL CHECKS PASSED ✅');
  process.exit(failed ? 1 : 0);
})();
