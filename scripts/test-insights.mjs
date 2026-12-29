// Run: npm run test:insights  — checks the insights rules and signature helpers on sample payloads.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { orderInsights, responseInsights, explainDe39, mpgsInsights, isMpgsBody, cybsInsights, isCybsBody } from '../lib/insights.js';

const pick = (list, key) => list.find((i) => i.key === key);

// 1. Success, 3DS Y / ECI 02 on Mastercard, CyberSource pay leg (shape from pgw-order-model-reference.md)
const ok = {
  orderId: 'ca7e', merchantReferenceId: 'CIT-1', status: 'Success', detailedStatus: 'Paid', gatewayDecision: 'Reject', isTest: false,
  currency: 'AED', amount: 1, totalAuthorizedAmount: 1, totalCapturedAmount: 1, totalRefundedAmount: 0, initiatedBy: 'Internet',
  isPayWithToken: true, isTokenPayment: true, tokenId: '40e6',
  paymentMethod: { type: 'Card', brand: 'mastercard', maskedCardNumber: '557652******2860', fundingType: 'DEBIT', issuingBank: 'ABU DHABI COMMERCIAL BANK', issuingCountry: 'ARE' },
  transactions: [
    { type: 'Authentication', status: 'Success', codes: { responseCode: '000', detailedResponseCode: '000' }, authenticationDetails: { acsEci: '02', transactionStatus: 'Y', protocolVersion: '2.2.0' } },
    { type: 'Pay', status: 'Success', rrn: '621017060458', authorizationCode: '083190', codes: { responseCode: '000', detailedResponseCode: '000' }, cybersourceDetails: { networkTransactionId: '0729WDRT6N5WS', processorInfoResponseCode: '00' } },
  ],
};
let ins = orderInsights(ok);
assert.equal(pick(ins, 'outcome').tone, 'good');
assert.match(pick(ins, 'outcome').value, /Paid/);
assert.equal(pick(ins, 'auth').value, 'Fully authenticated');
assert.equal(pick(ins, 'liability').value, 'Shifted to issuer');
assert.equal(pick(ins, 'processor').value, 'CyberSource');
assert.equal(pick(ins, 'credential').value, 'Geidea token (card on file)');
assert.ok(pick(ins, 'gd'), 'flags gatewayDecision Reject on success');
assert.ok(!pick(ins, 'decline'));

// 2. Visa attempt ECI 06 → liability shift; Visa ECI 07 → no shift
const visa = (eci, ts) => ({ ...ok, paymentMethod: { ...ok.paymentMethod, brand: 'visa' }, transactions: [{ ...ok.transactions[0], authenticationDetails: { acsEci: eci, transactionStatus: ts } }, ok.transactions[1]] });
assert.equal(pick(orderInsights(visa('06', 'A')), 'liability').value, 'Shifted to issuer');
assert.equal(pick(orderInsights(visa('07', 'U')), 'liability').value, 'Stays with merchant / acquirer');
// Mastercard with Visa-style ECI 05 must NOT shift
assert.equal(pick(orderInsights({ ...ok, transactions: [{ ...ok.transactions[0], authenticationDetails: { acsEci: '05', transactionStatus: 'Y' } }, ok.transactions[1]] }), 'liability').value, 'Stays with merchant / acquirer');

// 3. Decline with acquirer code 51 + 3DS fail code
const declined = { ...ok, status: 'Failed', detailedStatus: 'Failed', transactions: [ok.transactions[0], { type: 'Pay', status: 'Failed', codes: { responseCode: '999', detailedResponseCode: '999', acquirerCode: '51', acquirerMessage: 'Insufficient funds' } }] };
ins = orderInsights(declined);
assert.equal(pick(ins, 'decline').value, 'Insufficient funds / over limit');
assert.match(pick(ins, 'decline').note, /different amount or card/);
const failed3ds = { ...ok, status: 'Failed', detailedStatus: 'AuthenticationFailed', transactions: [{ type: 'Authentication', status: 'Failed', codes: { responseCode: '300', detailedResponseCode: '004' }, authenticationDetails: { acsEci: '00', transactionStatus: 'N' } }] };
ins = orderInsights(failed3ds);
assert.match(pick(ins, 'decline').value, /3DS failed/);
assert.equal(pick(ins, 'auth').value, 'Failed');

// 4. MIT: no auth expected, network token marker, MAC 03
const mit = { ...ok, initiatedBy: 'Merchant', agreementId: 'agg-1', agreementType: 'Unscheduled', transactions: [{ type: 'Pay', status: 'Success', codes: { responseCode: '000' }, cybersourceDetails: { paymentSolution: '014', merchantAdviceCode: '03' } }] };
ins = orderInsights(mit);
assert.equal(pick(ins, 'auth').tone, 'info');
assert.match(pick(ins, 'auth').note, /MIT/);
assert.equal(pick(ins, 'credential').value, 'Scheme (network) token');
assert.equal(pick(ins, 'mac').value, 'Do not try again');
assert.match(pick(ins, 'cof').value, /Merchant-initiated/);

// 5. Response-level: MOTO not enabled, 401, validation errors, session created
assert.match(pick(responseInsights({ status: 200, res_body: { responseCode: '110', detailedResponseCode: '019', responseMessage: 'x' } }), 'code').value, /MOTO/);
assert.equal(pick(responseInsights({ status: 401, res_body: null }), 'http').value, 'Authentication to Geidea failed');
assert.match(pick(responseInsights({ status: 400, res_body: { errors: { Signature: ['invalid'] } } }), 'validation').value, /Signature/);
assert.ok(pick(responseInsights({ status: 200, res_body: { responseCode: '000', detailedResponseCode: '000', session: { id: 's1' } } }), 'session'));
assert.equal(responseInsights({ error: 'Timed out after 30 s' })[0].key, 'net');
assert.equal(explainDe39('5').code, '05');

// 6. Signature recipe = reference §2 (HMAC-SHA256, key apiPassword, Base64; amount 2 dp)
const hm = (d, k) => crypto.createHmac('sha256', k).update(d).digest('base64');
const { sessionSignature, refundSignature, tokenPaySignature, geideaTimestamp } = await import('./sig-shim.mjs');
assert.equal(sessionSignature('PK', 1, 'AED', 'REF', 'TS', 'PWD'), hm('PK1.00AEDREFTS', 'PWD'));
assert.equal(refundSignature('TS', 'PK', 2.5, 'OID', 'PWD'), hm('TSPK2.50OID', 'PWD'));
assert.equal(tokenPaySignature('PK', 'SID', 'PWD'), hm('PKSID', 'PWD'));
assert.equal(geideaTimestamp(new Date(Date.UTC(2026, 10, 10, 14, 59, 0))), '11/10/2026 02:59:00 PM');
assert.equal(geideaTimestamp(new Date(Date.UTC(2026, 0, 2, 0, 5, 9))), '01/02/2026 12:05:09 AM');

// 7. Summary record from fetch-by-reference (real response 13-Nov-2026): no false "no 3DS / merchant liable"; USD settlement flagged
const summary = { status: 'Success', detailedStatus: 'Paid', currency: 'AED', amount: 1, transactions: [], paymentMethod: null, threeDSecureId: '4b3a', initiatedBy: 'Internet', totalAuthorizedAmount: 0,
  multiCurrency: { authAmount: 1, authCurrency: 'AED', exchangeRate: 0.272294, settleAmount: 0.27, settleCurrency: 'USD', exchangeFeeAmount: 0 } };
ins = orderInsights(summary);
assert.equal(pick(ins, 'auth').value, 'Not in this response');
assert.ok(!pick(ins, 'liability'));
assert.equal(pick(ins, 'summary').value, 'Summary record only');
assert.match(pick(ins, 'settle').value, /USD/);
assert.equal(pick(ins, 'credential').value, 'Not in this response');
assert.match(pick(responseInsights({ status: 200, res_body: { responseCode: '110', detailedResponseCode: '013' } }), 'code').value, /billing address/);

// 8. Real MPGS order (13-Nov-2026, TS-8C58EA6E): providerType, acquirer link, CVV
const mpgs = { status: 'Success', detailedStatus: 'Paid', currency: 'AED', initiatedBy: 'Internet', paymentMethod: { type: 'Card', brand: 'mastercard', maskedCardNumber: '549284******8240' },
  transactions: [
    { type: 'Authentication', status: 'Success', providerType: 'MPGS', authenticationDetails: { acsEci: '02', transactionStatus: 'Y', protocolVersion: '2.2.0' }, codes: { responseCode: '000' } },
    { type: 'Pay', status: 'Success', providerType: 'MPGS', rrn: '631716008197', authorizationCode: 'T90490', acquirer: { id: 'GEIDEA_UAE_S2I', transactionId: 'NP4DHC' }, authorizationResponse: { financialNetworkCode: 'MCW', cardSecurityCodeError: 'M' }, codes: { responseCode: '000', acquirerCode: '00' } },
  ] };
ins = orderInsights(mpgs);
assert.equal(pick(ins, 'processor').value, 'MPGS');
assert.match(pick(ins, 'processor').note, /GEIDEA_UAE_S2I/);
assert.equal(pick(ins, 'cvv').value, 'CVV matched');
assert.equal(pick(ins, 'liability').value, 'Shifted to issuer');

// 9. Refunded order: processor/RRN must come from the Pay transaction, not the Refund
const refunded = { ...mpgs, detailedStatus: 'Refunded', transactions: [...mpgs.transactions, { type: 'Refund', status: 'Success', providerType: null, rrn: '631717006147', acquirer: { id: 'GEIDEA_UAE_S2I' }, codes: { responseCode: '000' } }] };
ins = orderInsights(refunded);
assert.equal(pick(ins, 'processor').value, 'MPGS');
assert.match(pick(ins, 'processor').note, /631716008197/);
assert.ok(!pick(ins, 'decline'));

// 10. Direct MPGS: MIT PAY with a network token (shape from POC run 2, MIT 2)
const mpgsMit = {
  merchant: '20100000101', result: 'SUCCESS',
  order: { id: 'MIT-1794382571637', amount: 1, currency: 'AED', status: 'CAPTURED', totalAuthorizedAmount: 1, totalCapturedAmount: 1, totalRefundedAmount: 0, authenticationStatus: 'AUTHENTICATION_NOT_IN_EFFECT' },
  response: { acquirerCode: '00', gatewayCode: 'APPROVED' },
  sourceOfFunds: { type: 'SCHEME_TOKEN', token: '4439130805503259', provided: { card: { brand: 'VISA', deviceSpecificNumber: '412013xxxxxx3057', deviceSpecificExpiry: { month: '11', year: '28' }, number: 'xxxxxxxxxxxx3259', paymentAccountReference: 'V0010015823316295441254374179', storedOnFile: 'STORED', fundingMethod: 'DEBIT' } } },
  transaction: { id: '1', type: 'PAYMENT', source: 'MERCHANT', authenticationStatus: 'AUTHENTICATION_NOT_IN_EFFECT', acquirer: { id: 'GEIDEA_UAE_S2I' }, receipt: '631712345678', authorizationCode: '488764' },
  agreement: { id: 'AGR-1794382521719', type: 'UNSCHEDULED' },
  authorizationResponse: { financialNetworkCode: 'VNT', transactionIdentifier: '586315273721103', posEntryMode: '102' },
};
assert.ok(isMpgsBody(mpgsMit));
assert.ok(!isMpgsBody(ok) && !isMpgsBody({ responseCode: '000', order: ok }));
ins = responseInsights({ status: 201, res_body: mpgsMit });
assert.equal(pick(ins, 'outcome').tone, 'good');
assert.equal(pick(ins, 'credential').value, 'Scheme (network) token');
assert.match(pick(ins, 'credential').note, /412013/);
assert.equal(pick(ins, 'cof').value, 'Merchant-initiated (MIT)');
assert.match(pick(ins, 'processor').note, /586315273721103/);
assert.equal(pick(ins, 'pgw').value, 'Not in PGW');

// 11. MPGS decline + error + token responses
ins = mpgsInsights({ result: 'FAILURE', merchant: 'X', order: { id: 'A', status: 'FAILED' }, response: { gatewayCode: 'INSUFFICIENT_FUNDS', acquirerCode: '51' }, transaction: { id: '1', type: 'PAYMENT', source: 'INTERNET' }, sourceOfFunds: { type: 'CARD', provided: { card: { brand: 'MASTERCARD' } } } });
assert.equal(pick(ins, 'outcome').tone, 'bad');
assert.match(pick(ins, 'decline').value, /Insufficient/);
ins = responseInsights({ status: 400, res_body: { error: { cause: 'INVALID_REQUEST', explanation: 'Card token must not be supplied', field: 'tokenid', validationType: 'INVALID' }, result: 'ERROR' } });
assert.equal(pick(ins, 'code').value, 'Card token must not be supplied');
ins = responseInsights({ status: 200, res_body: { repositoryId: 'NETWORK_TOKEN_NE', result: 'SUCCESS', schemeToken: { provider: 'MDES' }, status: 'VALID', token: '0A151FC6E30A' } });
assert.match(pick(ins, 'credential').value, /MDES/);
ins = responseInsights({ status: 200, res_body: { repositoryId: 'NETWORK_TOKEN', result: 'SUCCESS', status: 'VALID', token: '4439130805503259' } });
assert.equal(pick(ins, 'credential').tone, 'warn');

// 12. MPGS retrieve order with 3DS (ECI 02 Mastercard) then PAY
ins = mpgsInsights({ id: 'MP-1', status: 'CAPTURED', currency: 'AED', totalAuthorizedAmount: 1, totalCapturedAmount: 1, totalRefundedAmount: 0, authenticationStatus: 'AUTHENTICATION_SUCCESSFUL', transaction: [
  { result: 'SUCCESS', transaction: { id: '3DS-a', type: 'AUTHENTICATION', authenticationStatus: 'AUTHENTICATION_SUCCESSFUL' }, authentication: { '3ds': { acsEci: '02' }, '3ds2': { transactionStatus: 'Y', protocolVersion: '2.2.0' }, version: '3DS2' } },
  { result: 'SUCCESS', response: { gatewayCode: 'APPROVED', acquirerCode: '00', cardSecurityCode: { gatewayCode: 'MATCH' } }, transaction: { id: 'PAY-1', type: 'PAYMENT', source: 'INTERNET', acquirer: { id: 'GEIDEA_UAE_S2I' } }, sourceOfFunds: { type: 'CARD', provided: { card: { brand: 'MASTERCARD', number: '525601xxxxxx2492' } } } },
] });
assert.equal(pick(ins, 'auth').value, 'Fully authenticated');
assert.equal(pick(ins, 'liability').value, 'Shifted to issuer');
assert.equal(pick(ins, 'cvv').value, 'CVV matched');
assert.match(pick(ins, 'outcome').value, /Paid/);

// 13. Direct CYBS: Visa CIT with instrument identifier → network token (11-Nov POC)
const cyCit = { id: '7943857634526797404891', status: 'AUTHORIZED', submitTimeUtc: '2026-11-11T08:30:00Z', clientReferenceInformation: { code: 'GDNT-1' },
  processingInformation: { paymentSolution: '015' }, paymentInformation: { bin: '412013', card: { type: '001', suffix: '3259' }, tokenizedCard: { requestorId: '40020570030', assuranceMethod: '10' } },
  processorInformation: { approvalCode: '398536', networkTransactionId: '466315305642258', responseCode: '00', paymentAccountReferenceNumber: 'V0010015823316295441254374179', merchantNumber: '20100000202', cardVerification: { resultCode: 'M' } },
  orderInformation: { amountDetails: { authorizedAmount: '1.00', currency: 'AED' } } };
assert.ok(isCybsBody(cyCit) && !isMpgsBody(cyCit) && !isCybsBody(mpgsMit) && !isCybsBody({ responseCode: '000', order: ok }));
ins = responseInsights({ status: 201, res_body: cyCit });
assert.equal(pick(ins, 'outcome').value, 'Authorized');
assert.equal(pick(ins, 'credential').value, 'Scheme (network) token');
assert.match(pick(ins, 'credential').note, /Geidea Visa token requestor/);
assert.match(pick(ins, 'processor').note, /466315305642258/);
// DM reject + challenge + II
ins = cybsInsights({ id: '1', status: 'DECLINED', submitTimeUtc: 'x', errorInformation: { reason: 'DECISION_PROFILE_REJECT', message: 'Decision profile reject' }, riskInformation: { profile: { earlyDecision: 'REJECT' }, score: { result: '37' } } });
assert.equal(pick(ins, 'outcome').tone, 'bad');
assert.ok(pick(ins, 'risk'));
ins = cybsInsights({ id: '2', status: 'PENDING_AUTHENTICATION', submitTimeUtc: 'x', consumerAuthenticationInformation: { stepUpUrl: 'https://x', authenticationTransactionId: 'abc', specificationVersion: '2.2.0' } });
assert.equal(pick(ins, 'auth').value, 'Challenge required');
ins = responseInsights({ status: 200, res_body: { id: '7042990005616383259', state: 'ACTIVE', card: { number: '443913XXXXXX3259' }, tokenizedCard: { state: 'ACTIVE', type: 'visa', number: '412013XXXXXX3057', expirationMonth: '11', expirationYear: '2028' }, _links: {} } });
assert.match(pick(ins, 'credential').value, /VTS/);
ins = cybsInsights({ id: '3', status: 'AUTHORIZED', submitTimeUtc: 'x', consumerAuthenticationInformation: { eciRaw: '05', paresStatus: 'Y', specificationVersion: '2.2.0' }, paymentInformation: { card: { type: '001' } }, processorInformation: { responseCode: '00', approvalCode: '1' } });
assert.equal(pick(ins, 'liability').value, 'Shifted to issuer');

// 14. R32: token inquiry states and the before-authentication verdict
const { readToken, tokenVerdict } = await import('../lib/tokenState.js');
const v = (gw, r, rule) => tokenVerdict(readToken(gw, r), rule).code;
const mp = (o) => ({ ok: true, status: 200, json: { result: 'SUCCESS', token: 'A', status: 'VALID', ...o } });
assert.equal(v('mpgs', mp({ schemeToken: { provider: 'VTS' } })), 'ACTIVE');
assert.equal(v('mpgs', mp({ status: 'INVALID' })), 'TOKEN_NOT_ACTIVE');
assert.equal(v('mpgs', mp({ schemeToken: { provider: 'VTS', status: 'SUSPENDED' } })), 'NT_IGNORED');
assert.equal(v('mpgs', mp({ schemeToken: { provider: 'VTS', status: 'SUSPENDED' } }), 'nt'), 'NT_NOT_ACTIVE');
assert.equal(v('mpgs', mp({ schemeToken: { status: 'PROVISIONING' } }), 'nt'), 'ACTIVE');
assert.equal(v('mpgs', { ok: false, status: 400, json: { result: 'ERROR', error: { cause: 'INVALID_REQUEST', explanation: 'Token not found' } } }), 'NOT_FOUND');
for (const status of [0, 401, 429, 500]) assert.equal(v('mpgs', { ok: false, status, json: null, error: status ? null : 'fetch failed' }), 'CHECK_FAILED');
const cyT = (state, nt) => ({ ok: true, status: 200, json: { id: '7', state, tokenizedCard: nt && { state: nt } } });
assert.equal(v('cybs', cyT('ACTIVE', 'ACTIVE'), 'nt'), 'ACTIVE');
assert.equal(v('cybs', cyT('CLOSED', 'ACTIVE')), 'TOKEN_NOT_ACTIVE');
assert.equal(v('cybs', cyT('ACTIVE', 'SUSPENDED'), 'nt'), 'NT_NOT_ACTIVE');
assert.equal(v('cybs', { ok: false, status: 404, json: { errors: [{ message: 'Token not found' }] } }), 'NOT_FOUND');
assert.equal(pick(responseInsights({ status: 200, res_body: { result: 'SUCCESS', repositoryId: 'R', token: 'A', status: 'VALID', schemeToken: { provider: 'VTS', status: 'SUSPENDED' } } }), 'credential').tone, 'bad');
assert.equal(pick(responseInsights({ status: 200, res_body: { responses: [{ resource: 'instrumentIdentifier', httpStatus: 201, id: '704' }] } }), 'token').value, '704');

// 15. R35: PGW networkTokenDetails per transaction
const D = { isNetworkToken: true, tokenProvider: 'VTS', maskedTokenNumber: '4120130000000000', tokenExpiryMonth: null, tokenExpiryYear: null, paymentAccountReference: 'P1' };
const ntOrd = (...tx) => orderInsights({ status: 'Success', detailedStatus: 'Paid', currency: 'AED', isPayWithToken: true, paymentMethod: { type: 'card' }, transactions: tx });
ins = ntOrd({ type: 'Authentication', status: 'Success' }, { type: 'Pay', status: 'Success', networkTokenDetails: D }, { type: 'Refund', status: 'Success', networkTokenDetails: { ...D } });
assert.equal(pick(ins, 'credential').value, 'Scheme (network) token');
assert.equal(pick(ins, 'nt0').value, 'Network token (VTS)');
assert.equal(pick(ins, 'nt1').tone, 'good');
ins = ntOrd({ type: 'Pay', status: 'Success', networkTokenDetails: D }, { type: 'Refund', status: 'Success', networkTokenDetails: { ...D, paymentAccountReference: 'P2' } });
assert.equal(pick(ins, 'nt1').tone, 'bad'); assert.match(pick(ins, 'nt1').note, /paymentAccountReference/);
ins = ntOrd({ type: 'Pay', status: 'Success', networkTokenDetails: D }, { type: 'Refund', status: 'Success', networkTokenDetails: null });
assert.equal(pick(ins, 'nt1').tone, 'bad');
ins = ntOrd({ type: 'Pay', status: 'Success', networkTokenDetails: { ...D, isNetworkToken: false, tokenProvider: null } });
assert.equal(pick(ins, 'credential').value, 'Geidea token (card on file)'); assert.equal(pick(ins, 'nt0').value, 'Not a network token');
ins = ntOrd({ type: 'Pay', status: 'Success', networkTokenDetails: null });
assert.equal(pick(ins, 'nt0').value, 'null');
ins = ntOrd({ type: 'Pay', status: 'Success' });
assert.equal(pick(ins, 'nt').value, 'Not in this response');
const { isLiveMoney } = await import('../lib/env.js');
assert.deepEqual(['test', 'staging', 'production'].map(isLiveMoney), [false, true, true]);

console.log('All insights and signature checks passed');
