/** Architecture fitness rules — see .agents/rules/backend-packages.md. Run with: pnpm --filter @flama/backend-cache arch */
module.exports = require('@flama/tsconfig/depcruise/backend-package.cjs')({ name: 'cache' });
