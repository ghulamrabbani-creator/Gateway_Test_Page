// Run: npm run test:replay — the 'As PGW' bodies must equal the ones in PGW's log (29-Dec-2026, order 3a198d16)
import assert from 'node:assert/strict';
import { REPLAY, replayOf, replayVerifyBody, replayInitiateBody, replayPayBody } from '../lib/pgwReplay.js';

const token = 'T'.repeat(32);
assert.deepEqual(replayVerifyBody({ currency: 'AED', token }), { apiOperation: 'VERIFY', order: { currency: 'AED' }, sourceOfFunds: { type: 'CARD', token, provided: { card: { storedOnFile: 'STORED' } } }, transaction: { source: 'INTERNET' } });
assert.deepEqual(replayInitiateBody({ apiOperation: 'INITIATE_AUTHENTICATION', authentication: { acceptVersions: 'x', purpose: 'PAYMENT_TRANSACTION', channel: 'PAYER_BROWSER' }, order: { currency: 'AED' }, sourceOfFunds: { token } }, token),
  { apiOperation: 'INITIATE_AUTHENTICATION', authentication: { purpose: 'PAYMENT_TRANSACTION', channel: 'PAYER_BROWSER' }, order: { currency: 'AED' }, sourceOfFunds: { provided: { card: {} }, token } });
const pay = (k) => replayPayBody({ replay: REPLAY[k], operation: 'PAY', amount: 0.11, currency: 'AED', token, sessionId: 'S', authTxnId: 'A' });
const pgw = { apiOperation: 'PAY', authentication: { transactionId: 'A' }, order: { amount: '0.11', currency: 'AED' }, session: { id: 'S' }, sourceOfFunds: { type: 'CARD', provided: { card: { storedOnFile: 'STORED' } }, token }, customer: {}, transaction: { reference: 'A', source: 'INTERNET' }, airline: {} };
assert.deepEqual(pay('pgw'), pgw);
assert.deepEqual(pay('noVerify'), pgw);
assert.equal(REPLAY.noVerify.verify, 'none');
{ const { type, ...sof } = pgw.sourceOfFunds; assert.deepEqual(pay('noType'), { ...pgw, sourceOfFunds: sof }); }
{ const { customer, airline, ...rest } = pgw; assert.deepEqual(pay('noEmpties'), rest); }
assert.equal(replayOf({ auth: '3ds', pgwReplay: 'pgw' }, null), null);
assert.equal(replayOf({ auth: 'none', pgwReplay: 'pgw' }, token), null);
assert.equal(replayOf({ auth: '3ds', pgwReplay: 'off' }, token), null);
assert.equal(replayOf({ auth: '3ds', pgwReplay: 'constructor' }, token), null);
assert.equal(replayOf({ auth: '3ds', pgwReplay: 'pgw' }, token), REPLAY.pgw);
console.log('replay: all checks passed');
