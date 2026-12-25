// PayGlocal request signing and encryption. Pure: no database, no network, so scripts/test-payglocal.mjs can run it.
// Recipe from PayGlocal's official PHP SDK (github.com/PayGlocal-Technologies/payglocal-php-sdk, payglocal.php and refund.php)
// and the INReach Integration Guide v1.1.0, section 3:
//   body   = JWE compact, RSA-OAEP-256 + A128CBC-HS256, encrypted with PayGlocal's public certificate (PUBCERT)
//            protected header { issued-by: MID, enc, exp: 30000, iat: "<epoch ms>", alg, kid: PUBCERT key ID }
//   header x-gl-token-external = JWS compact, RS256, signed with the merchant private key (PVT-KEY)
//            protected header { issued-by: MID, is-digested: "true", alg: RS256, x-gl-enc: "true", x-gl-merchantId: MID, kid: PVT-KEY key ID }
//            payload { digest: Base64(SHA-256(<JWE compact string>)), digestAlgorithm: "SHA-256", exp: 300000, iat: "<epoch ms>" }
//   Content-Type: text/plain
// What a GET (Get Status) signs is not documented: the bench lets the admin choose (see statusDigestInput).
import crypto from 'crypto';
import { CompactEncrypt, CompactSign, compactVerify, compactDecrypt, decodeProtectedHeader } from 'jose';

const enc = new TextEncoder();
const dec = new TextDecoder();

export const privateKeyFrom = (pem) => crypto.createPrivateKey(String(pem).trim());
// Accepts an X.509 certificate or a public key in PEM
export const publicKeyFrom = (pem) => crypto.createPublicKey(String(pem).trim());

export const sha256b64 = (s) => crypto.createHash('sha256').update(s).digest('base64');

export async function buildJwe(payload, { mid, pubKid, pubKey, now = Date.now() }) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return new CompactEncrypt(enc.encode(body))
    .setProtectedHeader({ 'issued-by': mid, enc: 'A128CBC-HS256', exp: 30000, iat: String(now), alg: 'RSA-OAEP-256', kid: pubKid })
    .encrypt(pubKey);
}

export async function buildJws(digestInput, { mid, privKid, privKey, encrypted = true, extraHeader = {}, now = Date.now() }) {
  const payload = { digest: sha256b64(digestInput), digestAlgorithm: 'SHA-256', exp: 300000, iat: String(now) };
  const header = { 'issued-by': mid, 'is-digested': 'true', alg: 'RS256', 'x-gl-enc': encrypted ? 'true' : 'false', 'x-gl-merchantId': mid, kid: privKid, ...extraHeader };
  const jws = await new CompactSign(enc.encode(JSON.stringify(payload))).setProtectedHeader(header).sign(privKey);
  return { jws, header, payload };
}

// What the JWS digests on a GET with no body. 'path' = request path (e.g. /gl/v1/inreach/payments/gl_x/status/),
// 'url' = full URL, 'empty' = empty string. Undocumented by PayGlocal; the bench records which one worked.
export function statusDigestInput(mode, url) {
  if (mode === 'empty') return '';
  if (mode === 'url') return url;
  return new URL(url).pathname;
}

// Decode any compact JWT/JWS without trusting it
export function decodeCompact(token) {
  const parts = String(token || '').split('.');
  const part = (i) => { try { return JSON.parse(Buffer.from(parts[i] || '', 'base64url').toString('utf8')); } catch { return null; } };
  return { header: part(0), payload: parts.length === 3 ? part(1) : null, parts: parts.length };
}

// Verify a PayGlocal token (x-gl-token on the callback, or a webhook JWS) with a public key or certificate.
// PayGlocal tokens carry exp as a duration (e.g. 300000) and iat in ms, so no JWT time checks are run here.
export async function verifyCompact(token, pubKey) {
  const { header, payload } = decodeCompact(token);
  if (!pubKey) return { valid: null, header, payload, note: 'No certificate saved to verify with' };
  try {
    const r = await compactVerify(String(token), pubKey);
    let p = null;
    try { p = JSON.parse(dec.decode(r.payload)); } catch { p = dec.decode(r.payload); }
    return { valid: true, header: r.protectedHeader, payload: p };
  } catch (e) {
    return { valid: false, header, payload, note: e.code || e.message };
  }
}

// Test helper: what PayGlocal's server would do with our request
export async function openJwe(jwe, privKey) {
  const r = await compactDecrypt(jwe, privKey);
  return { header: r.protectedHeader, payload: JSON.parse(dec.decode(r.plaintext)) };
}
export const headerOf = (t) => { try { return decodeProtectedHeader(t); } catch { return null; } };

// Short form of a token for logs (never the whole signature)
export const clip = (t) => (t ? `${String(t).slice(0, 24)}…(${String(t).length} chars)` : t);
