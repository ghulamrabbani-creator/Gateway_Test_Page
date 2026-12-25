// R34: PayGlocal (INReach) sandbox route. Settings and keys in partner_credentials (provider 'payglocal');
// the private key is stored encrypted (AES-256-GCM, lib/crypto.js) and never sent to the browser.
// Endpoints: INReach Integration Guide v1.1.0 (Project_Feed/PayGlocal), sections 3, 4, 7, 8.
import { db } from './db';
import { encrypt, decrypt } from './crypto';
import { logStart, logEnd } from './apilog';
import { buildJwe, buildJws, statusDigestInput, privateKeyFrom, publicKeyFrom, clip } from './pgCrypto';

export const PG_ENV = 'uat';
export const PG_DEFAULTS = {
  host: 'https://api.uat.payglocal.com', // guide v1.1.0 §3; the PHP SDK and public docs use https://api.uat.payglocal.in
  apiPrefix: '/gl/v1/inreach', // guide v1.1.0 §4; the public docs use /gl/v1
  parentMid: 'uat_geidea',
  childMids: ['uat_geidea1', 'uat_gedea2'],
  privateKid: '',
  pubKid: '',
  signAs: 'child', // MID in issued-by / x-gl-merchantId: the transacting (child) MID or the parent
  kidMidName: 'x-gl-kid-mid', // guide v1.1.0 shows gl-kid-mid; the earlier guide x-gl-kid-mid
  kidMidPlace: 'both', // where the parent MID goes on a child MID call: http header, jws header, both, off
  statusDigest: 'path', // what the JWS digests on Get Status (undocumented): path, url, empty
  callbackBase: '', // optional override of the public base URL for merchantCallbackURL
};

export async function getPgRow() {
  const { data } = await db().from('partner_credentials').select('*').eq('provider', 'payglocal').eq('env', PG_ENV).maybeSingle();
  return data;
}

export async function pgSummary() {
  const r = await getPgRow();
  return {
    settings: { ...PG_DEFAULTS, ...(r?.settings || {}) },
    privateKeySet: !!r?.private_key_enc,
    pubcertSet: !!r?.pubcert,
    webhookCertSet: !!r?.webhook_cert,
    updatedAt: r?.updated_at || null,
  };
}

export async function savePg({ settings, privateKey, pubcert, webhookCert }) {
  const cur = await getPgRow();
  const row = { provider: 'payglocal', env: PG_ENV, settings: { ...PG_DEFAULTS, ...(cur?.settings || {}), ...(settings || {}) }, updated_at: new Date().toISOString() };
  if (privateKey) { privateKeyFrom(privateKey); row.private_key_enc = encrypt(privateKey.trim()); } // throws if not a key
  if (pubcert) { publicKeyFrom(pubcert); row.pubcert = pubcert.trim(); }
  if (webhookCert) { publicKeyFrom(webhookCert); row.webhook_cert = webhookCert.trim(); }
  const { error } = await db().from('partner_credentials').upsert(row);
  if (error) throw error;
}

export async function getPg() {
  const r = await getPgRow();
  const s = { ...PG_DEFAULTS, ...(r?.settings || {}) };
  const missing = [];
  if (!r?.private_key_enc) missing.push('private key');
  if (!r?.pubcert) missing.push('PayGlocal certificate');
  if (!s.privateKid) missing.push('private key ID');
  if (!s.pubKid) missing.push('certificate key ID');
  return {
    s,
    missing,
    privKey: r?.private_key_enc ? privateKeyFrom(decrypt(r.private_key_enc)) : null,
    pubKey: r?.pubcert ? publicKeyFrom(r.pubcert) : null,
    webhookKey: r?.webhook_cert ? publicKeyFrom(r.webhook_cert) : null,
  };
}

// One signed (and, with a body, encrypted) call to PayGlocal, logged in api_logs like every other route.
export async function pgCall(pg, { mid, method, path, payload, ref, action, user }) {
  const { s } = pg;
  const url = `${s.host.replace(/\/$/, '')}${s.apiPrefix}${path}`;
  const issuer = s.signAs === 'parent' ? s.parentMid : mid;
  const portfolio = mid !== s.parentMid && s.kidMidPlace !== 'off';
  const extraHeader = portfolio && ['jws', 'both'].includes(s.kidMidPlace) ? { [s.kidMidName]: s.parentMid } : {};
  const headers = { 'Content-Type': 'text/plain' };
  let body, jweHeader = null, digestOf;
  if (payload) {
    body = await buildJwe(payload, { mid: issuer, pubKid: s.pubKid, pubKey: pg.pubKey });
    jweHeader = JSON.parse(Buffer.from(body.split('.')[0], 'base64url').toString());
    digestOf = 'JWE body';
  } else {
    digestOf = statusDigestInput(s.statusDigest, url);
    headers['x-gl-merchantid'] = issuer;
    headers['x-gl-kid'] = s.privateKid;
  }
  const { jws, header: jwsHeader, payload: jwsPayload } = await buildJws(payload ? body : digestOf, { mid: issuer, privKid: s.privateKid, privKey: pg.privKey, encrypted: !!payload, extraHeader });
  headers['x-gl-token-external'] = jws;
  if (portfolio && ['http', 'both'].includes(s.kidMidPlace)) headers[s.kidMidName] = s.parentMid;

  const logRow = {
    order_ref: ref, action, env: PG_ENV, method, url, created_by: user?.user || 'system',
    req_headers: { ...headers, 'x-gl-token-external': clip(jws) },
    req_body: { sentAs: payload ? 'JWE (encrypted); plain payload shown here' : 'no body', payload: payload || null, jweHeader, jwsHeader, jwsPayload, jwsDigestOf: payload ? digestOf : `"${digestOf}" (status signing: ${s.statusDigest})`, mid, issuer },
  };
  const id = await logStart(logRow);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { method, headers, body: payload ? body : undefined, signal: AbortSignal.timeout(30000), cache: 'no-store' });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text ? { raw: text.slice(0, 4000) } : null; }
    await logEnd(id, logRow, { status: r.status, res_body: json, duration_ms: Date.now() - t0 });
    return { status: r.status, ok: r.ok, json };
  } catch (e) {
    await logEnd(id, logRow, { status: 0, error: e.name === 'TimeoutError' ? 'Timed out after 30 s' : e.message, duration_ms: Date.now() - t0 });
    return { status: 0, ok: false, json: null, error: e.message };
  }
}

// PayGlocal status → bench order status (guide v1.1.0 §8)
export function orderStatusFor(pgStatus) {
  const st = String(pgStatus || '').toUpperCase();
  if (st === 'SENT_FOR_CAPTURE') return 'Success';
  if (st === 'AUTHORIZED') return 'Authorized';
  if (st === 'CREATED' || st === 'INPROGRESS' || st === 'PENDING') return 'Pending';
  if (st === 'SENT_FOR_REFUND') return 'Refunded';
  return st ? 'Failed' : null;
}
export const isFinal = (st) => !['CREATED', 'INPROGRESS', 'AUTHORIZED', 'PENDING', ''].includes(String(st || '').toUpperCase());

// Log something PayGlocal sent us (browser callback or webhook)
export async function logInbound(ref, action, method, url, headers, body, status = 200) {
  const { error } = await db().from('api_logs').insert({ order_ref: ref || null, action, env: PG_ENV, method, url, req_headers: headers || null, req_body: null, status, res_body: body ?? null, duration_ms: 0, created_by: 'payglocal' });
  if (error) console.error('logInbound failed', error);
}

export async function pgOrder(ref) {
  const { data } = await db().from('orders').select('*').eq('ref', ref).eq('route', 'payglocal').maybeSingle();
  return data;
}

export async function updatePgOrder(row, patch, pgPatch = {}) {
  const options = { ...(row.options || {}), pg: { ...(row.options?.pg || {}), ...pgPatch } };
  const { data, error } = await db().from('orders').update({ ...patch, options, updated_at: new Date().toISOString() }).eq('ref', row.ref).select('*').single();
  if (error) throw error;
  return data;
}
