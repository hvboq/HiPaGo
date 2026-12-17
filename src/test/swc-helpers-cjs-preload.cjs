// Vitest 4.0's vmForks CommonJS executor resolves `require()` via Node's
// `Module._resolveFilename`, which matches `@swc/helpers` >=0.5.24's
// `"module-sync"` export condition (pointing to ESM `.js` files) on Node
// 22.12+ / 24, then executes the resolved file inside a CJS `vm.Script`.
// Redirect CJS `require()` of `@swc/helpers` to its official CJS exports so
// `jsdom` can keep `require(esm)` enabled while `next/*` CJS modules load.
/* eslint-disable @typescript-eslint/no-require-imports */
const Module = require('node:module');

const originalResolveFilename = Module._resolveFilename;

Module._resolveFilename = function resolveSwcHelpersCjs(request, parent, isMain, options) {
  if (typeof request === 'string') {
    if (request === '@swc/helpers' || request === '@swc/helpers/_') {
      return originalResolveFilename.call(
        this,
        '@swc/helpers/cjs/index.cjs',
        parent,
        isMain,
        options,
      );
    }
    if (request.startsWith('@swc/helpers/_/')) {
      const helper = request.slice('@swc/helpers/_/'.length);
      return originalResolveFilename.call(
        this,
        `@swc/helpers/cjs/${helper}.cjs`,
        parent,
        isMain,
        options,
      );
    }
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
