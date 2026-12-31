// Run: npm run test:replay — the 'As PGW' bodies must equal the ones in PGW's log (29-Dec-2026, order 3a198d16)
import assert from 'node:assert/strict';
import { REPLAY, replayOf, replayVerifyBody, replayInitiateBody, replayPayBody, verifyOrderId, verifyStops, verifyBeforePay } from '../lib/pgwReplay.js';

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
assert.equal(verifyOrderId(REPLAY.pgw, 'X'), 'X');
assert.equal(verifyOrderId(REPLAY.ownOrder, 'X'), 'X-V');
assert.equal(verifyOrderId(REPLAY.both, 'x'.repeat(40)).length, 40);
assert.deepEqual(Object.keys(REPLAY).filter((k) => verifyBeforePay(REPLAY[k])), ['pgw', 'noType', 'noEmpties']);
assert.deepEqual(Object.keys(REPLAY).filter((k) => verifyStops(REPLAY[k])), ['ownOrder', 'tokenOnly', 'both']);
assert.equal('type' in replayVerifyBody({ currency: 'AED', token, replay: REPLAY.tokenOnly }).sourceOfFunds, false);
assert.equal(replayVerifyBody({ currency: 'AED', token, replay: REPLAY.ownOrder }).sourceOfFunds.type, 'CARD');
assert.deepEqual(pay('ownOrder'), pgw);
assert.deepEqual(pay('tokenOnly'), pgw);
assert.deepEqual(pay('both'), pay('noType'));
console.log('replay: all checks passed');
