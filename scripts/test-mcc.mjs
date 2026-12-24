// Run: npm run test:mcc
import assert from 'node:assert/strict';
import { readMcc } from '../lib/mcc.js';

for (const m of ['6051', '6536', '6538']) assert.equal(readMcc({ order: { merchantCategoryCode: m } }).cashLike, true, m);
assert.deepEqual(readMcc({ order: { merchantCategoryCode: '8211' } }), { mcc: '8211', cashLike: false, name: null });
for (const j of [null, {}, { result: 'ERROR', error: { explanation: 'x' } }, { order: { merchantCategoryCode: '' } }]) assert.equal(readMcc(j).mcc, null);
console.log('mcc: all checks passed');
