const assert = require('node:assert/strict');
const { requestDefaults } = require('./defaults.cjs');
const config = requestDefaults();
assert.deepEqual(config, { client: 'fetch', manager: 'pnpm' });
assert.notEqual(requestDefaults(), config);
