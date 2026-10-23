import navigation from './navigation';
import shared from './shared';
import dashboard from './dashboard';
import statistics from './statistics';
import students from './students';
import teachers from './teachers';
import academics from './academics';
import planning from './planning';
import grades from './grades';
import finance from './finance';
import communication from './communication';
import administration from './administration';
import errors from './errors';

/**
 * The dashboard bundle: every `app` namespace, merged. Loaded once per language when the
 * dashboard first renders (runtime.ts → BUNDLES_FOR.app). A key may appear in only one namespace
 * — `npm run i18n:check` fails on a key two namespaces translate differently.
 */
const app = {
  ...navigation,
  ...shared,
  ...dashboard,
  ...statistics,
  ...students,
  ...teachers,
  ...academics,
  ...planning,
  ...grades,
  ...finance,
  ...communication,
  ...administration,
  ...errors,
};

export default app;
