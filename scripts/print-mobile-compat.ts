import { defaultRepoRoot, mobileCodeStamp } from '../apps/gateway/src/mobile/mobile-compat';

// Printed for `eduscola-app/tool/sync_app_compat.mjs` when a store build is cut.
process.stdout.write(mobileCodeStamp(defaultRepoRoot));
