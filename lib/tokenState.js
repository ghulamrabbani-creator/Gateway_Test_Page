// R32: reading a gateway token inquiry (pure: used by the server, the token inquiry page and the tests).
// MPGS GET /token/{id}: status VALID | INVALID is the gateway token. schemeToken.status (ACTIVE, PROVISIONING, SUSPENDED,
//   DEACTIVATED, INELIGIBLE, TOKENIZATION_UNAVAILABLE) is the network token: in the v100 docs, not in v73 or seen on v80.
// CYBS GET /tms/v1/instrumentidentifiers/{id}: state is the instrument identifier, tokenizedCard.state the network token.
const GW_OK = { mpgs: 'VALID', cybs: 'ACTIVE' };
const NT_DEAD = ['SUSPENDED', 'DEACTIVATED', 'DELETED', 'INACTIVE', 'CLOSED'];
export const NT_VERSION = '100'; // MPGS API version that documents schemeToken.status

export function readToken(gateway, r) {
  const j = r?.json || {};
  const found = !!r?.ok && !!(gateway === 'cybs' ? j.id : j.token);
  // 4xx about the token itself = the gateway answered "no such token"; sign-in, rate-limit, 5xx and network errors are not an answer
  const answered = found || (!r?.error && r?.status >= 400 && r.status < 500 && ![401, 403, 408, 429].includes(r.status));
  const message = j.error?.explanation || j.error?.cause || j.errorInformation?.message || j.errors?.[0]?.message || j.message || r?.error || null;
  return {
    gateway, http: r?.status || 0, answered, found, message: found ? null : message || `HTTP ${r?.status || 0}`,
    gw: found ? (gateway === 'cybs' ? j.state : j.status) || null : null,
    nt: found ? (gateway === 'cybs' ? j.tokenizedCard?.state : j.schemeToken?.status) || null : null,
    ntProvider: found ? (gateway === 'cybs' ? j.tokenizedCard?.type : j.schemeToken?.provider) || null : null,
  };
}

// rule 'gateway' = the PGW rule (gateway token only); 'nt' = also stop when the network token is blocked or gone.
export function tokenVerdict(t, rule = 'gateway') {
  const name = t.gateway === 'cybs' ? 'instrument identifier' : 'MPGS token';
  if (!t.answered) return { ok: false, code: 'CHECK_FAILED', text: `The inquiry got no usable answer (${t.message}), so the token state is unknown.` };
  if (!t.found) return { ok: false, code: 'NOT_FOUND', text: `The gateway did not return this token: ${t.message}.` };
  if (t.gw !== GW_OK[t.gateway]) return { ok: false, code: 'TOKEN_NOT_ACTIVE', text: `The ${name} is ${t.gw || 'without a status'}.` };
  if (NT_DEAD.includes(t.nt)) {
    return rule === 'nt'
      ? { ok: false, code: 'NT_NOT_ACTIVE', text: `The ${name} is ${t.gw}, but its network token is ${t.nt}.` }
      : { ok: true, code: 'NT_IGNORED', text: `The ${name} is ${t.gw}. Its network token is ${t.nt}, which the gateway-token-only rule ignores.` };
  }
  return { ok: true, code: 'ACTIVE', text: `The ${name} is ${t.gw}${t.nt ? ` and its network token is ${t.nt}` : t.ntProvider ? '; a network token exists but this response gives no status for it' : '; no network token in the response'}.` };
}
