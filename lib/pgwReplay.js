// R36: replay PGW's saved-token CIT on MPGS direct (staging order 3a198d16, 29-Dec-2026: PAY → 400 "Missing parameter").
// Pure helpers, safe on server and client. Each preset takes one suspect out of PGW's sequence:
//   verify: VERIFY calls on the payment's order ('both' = before 3DS and again before PAY, as in PGW's log)
//   cardType: PAY carries sourceOfFunds.type CARD next to the token
//   empties: PAY carries empty customer / airline objects
export const REPLAY = {
  pgw: { label: 'As PGW', verify: 'both', cardType: true, empties: true, hint: 'All calls as in the PGW log. Expected to fail the same way; the full MPGS error is on the order.' },
  noVerify: { label: 'A · No VERIFY', verify: 'none', cardType: true, empties: true, hint: 'If this one is paid, the VERIFY on the same order is the cause.' },
  noType: { label: 'B · No type', verify: 'both', cardType: false, empties: true, hint: 'If this one is paid, sourceOfFunds.type CARD in the PAY is the cause.' },
  noEmpties: { label: 'C · No empty objects', verify: 'both', cardType: true, empties: false, hint: 'If this one is paid, the empty customer / airline objects are the cause.' },
};
// Only a saved-token MPGS payment with 3DS can be replayed.
export const replayOf = (options, savedToken) => (savedToken && options?.auth === '3ds' && Object.hasOwn(REPLAY, options?.pgwReplay || '') ? REPLAY[options.pgwReplay] : null);

const card = (token) => ({ provided: { card: {} }, token });
export const replayVerifyBody = ({ currency, token }) => ({
  apiOperation: 'VERIFY',
  order: { currency },
  sourceOfFunds: { type: 'CARD', token, provided: { card: { storedOnFile: 'STORED' } } },
  transaction: { source: 'INTERNET' },
});
// The two 3DS calls: our body, reshaped to PGW's.
export function replayInitiateBody(body, token) {
  const { acceptVersions, ...authentication } = body.authentication;
  return { ...body, authentication, sourceOfFunds: card(token) };
}
export const replayAuthenticateBody = (body, token) => ({ ...body, sourceOfFunds: card(token), billing: { address: {} }, shipping: { address: {} } });
// The CVV stays in the Hosted Session (this server never sees it); PGW sends it as provided.card.securityCode.
export function replayPayBody({ replay, operation, amount, currency, token, sessionId, authTxnId }) {
  return {
    apiOperation: operation,
    authentication: { transactionId: authTxnId },
    order: { amount: Number(amount).toFixed(2), currency },
    session: { id: sessionId },
    sourceOfFunds: { ...(replay.cardType ? { type: 'CARD' } : {}), provided: { card: { storedOnFile: 'STORED' } }, token },
    transaction: { reference: authTxnId, source: 'INTERNET' },
    ...(replay.empties ? { customer: {}, airline: {} } : {}),
  };
}
