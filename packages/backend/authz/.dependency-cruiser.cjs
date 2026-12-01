/** Architecture fitness rules — see .agents/rules/backend-packages.md. Run with: pnpm --filter @flama/backend-authz arch */
module.exports = require('@flama/tsconfig/depcruise/backend-package.cjs')({ name: 'authz' });
