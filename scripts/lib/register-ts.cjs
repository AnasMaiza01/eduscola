/**
 * Loads TypeScript in the test processes with SWC: same output as the project's tsconfig
 * (CommonJS, legacy decorators + metadata for Nest's injection), no type checking.
 * Types are checked once by `npm run build`, not again by each of the ~100 suites.
 *   node -r ./scripts/lib/register-ts.cjs file.ts
 */
require('tsconfig-paths/register');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');

require('node:module')._extensions['.ts'] = (module, filename) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    swcrc: false,
    configFile: false,
    sourceMaps: 'inline',
    module: { type: 'commonjs' },
    jsc: {
      target: 'es2021',
      keepClassNames: true,
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true, useDefineForClassFields: false },
    },
  });
  module._compile(code, filename);
};
process.setSourceMapsEnabled(true);
