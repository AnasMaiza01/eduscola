import marketing from './marketing';
import auth from './auth';
import landing from './landing';

/**
 * The public-site bundle (runtime.ts → BUNDLES_FOR.site): every `marketing`-bundle namespace,
 * merged. Loaded on demand by public routes only, so the dashboard never downloads it.
 */
const site = {
  ...marketing,
  ...auth,
  ...landing,
};

export default site;
