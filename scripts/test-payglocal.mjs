// R34: PayGlocal signing/encryption round trip against a simulated PayGlocal server (no network, no keys from anywhere).
// Generates throwaway RSA keys: one pair for "Geidea" (PVT-KEY), one self-signed certificate for "PayGlocal" (PUBCERT).
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CompactSign, compactVerify } from 'jose';
import { buildJwe, buildJws, openJwe, verifyCompact, sha256b64, statusDigestInput, privateKeyFrom, publicKeyFrom } from '../lib/pgCrypto.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails++; };

const dir = mkdtempSync(join(tmpdir(), 'pgtest-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'pg.key'), '-out', join(dir, 'pg.cert'), '-days', '2', '-subj', '/CN=PayGlocal test'], { stdio: 'ignore' });
execFileSync('openssl', ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', join(dir, 'merchant.pem')], { stdio: 'ignore' });
const pgPriv = privateKeyFrom(readFileSync(join(dir, 'pg.key'), 'utf8'));
const pgCert = publicKeyFrom(readFileSync(join(dir, 'pg.cert'), 'utf8')); // X.509 certificate, like the GCC download
const mPrivPem = readFileSync(join(dir, 'merchant.pem'), 'utf8');
const mPriv = privateKeyFrom(mPrivPem);
const mPub = crypto.createPublicKey(mPriv);
ok(pgCert.asymmetricKeyType === 'rsa', 'certificate PEM loads as an RSA public key');

const payload = { merchantTxnId: 'PG-TEST-1', merchantUniqueId: 'PG-TEST-1', paymentData: { totalAmount: '10.00', txnCurrency: 'AED' }, merchantCallbackURL: 'https://example.test/api/payglocal/callback' };
const jwe = await buildJwe(payload, { mid: 'uat_geidea1', pubKid: 'kId-PUB', pubKey: pgCert });
const { jws } = await buildJws(jwe, { mid: 'uat_geidea1', privKid: 'kId-PRIV', privKey: mPriv, extraHeader: { 'x-gl-kid-mid': 'uat_geidea' } });

// --- what PayGlocal's server does ---
const opened = await openJwe(jwe, pgPriv);
ok(opened.header.alg === 'RSA-OAEP-256' && opened.header.enc === 'A128CBC-HS256', 'JWE uses RSA-OAEP-256 + A128CBC-HS256');
ok(opened.header.kid === 'kId-PUB' && opened.header['issued-by'] === 'uat_geidea1' && opened.header.exp === 30000 && /^\d{13}$/.test(opened.header.iat), 'JWE header: kid, issued-by, exp 30000, iat in ms (as the PHP SDK)');
ok(JSON.stringify(opened.payload) === JSON.stringify(payload), 'JWE decrypts to the exact payload');
const v = await compactVerify(jws, mPub);
const h = v.protectedHeader, p = JSON.parse(new TextDecoder().decode(v.payload));
ok(h.alg === 'RS256' && h.kid === 'kId-PRIV' && h['is-digested'] === 'true' && h['x-gl-enc'] === 'true' && h['x-gl-merchantId'] === 'uat_geidea1', 'JWS header as the PHP SDK');
ok(h['x-gl-kid-mid'] === 'uat_geidea', 'portfolio: parent MID in the JWS header when chosen');
ok(p.digest === sha256b64(jwe) && p.digestAlgorithm === 'SHA-256' && p.exp === 300000, 'JWS payload: Base64(SHA-256(JWE)), SHA-256, exp 300000');
let tampered = false;
try { await compactVerify(jws.slice(0, -4) + 'AAAA', mPub); } catch { tampered = true; }
ok(tampered, 'a changed signature is rejected');

// --- Get Status signing inputs ---
const url = 'https://api.uat.payglocal.com/gl/v1/inreach/payments/gl-123/status/';
ok(statusDigestInput('path', url) === '/gl/v1/inreach/payments/gl-123/status/', 'status signs the path by default');
ok(statusDigestInput('empty', url) === '' && statusDigestInput('url', url) === url, 'status signing options: empty, full URL');
const st = await buildJws(statusDigestInput('path', url), { mid: 'uat_geidea1', privKid: 'kId-PRIV', privKey: mPriv, encrypted: false });
ok(st.header['x-gl-enc'] === 'false', 'GET calls say x-gl-enc false');

// --- callback token from PayGlocal (guide §2: issued-by GLOCAL, RS256, kid GLOCAL-KID) ---
const cbPayload = { status: 'SENT_FOR_CAPTURE', gid: 'gl-883qjfn9', merchantUniqueId: 'PG-TEST-1', iat: '1422779638' };
const cb = await new CompactSign(new TextEncoder().encode(JSON.stringify(cbPayload))).setProtectedHeader({ 'issued-by': 'GLOCAL', 'is-digested': 'false', alg: 'RS256', kid: 'GLOCAL-KID' }).sign(pgPriv);
const good = await verifyCompact(cb, pgCert);
ok(good.valid === true && good.payload.merchantUniqueId === 'PG-TEST-1', 'callback x-gl-token verifies with the PayGlocal certificate');
const forged = await new CompactSign(new TextEncoder().encode(JSON.stringify({ ...cbPayload, status: 'SENT_FOR_CAPTURE' }))).setProtectedHeader({ alg: 'RS256', kid: 'GLOCAL-KID' }).sign(mPriv);
const bad = await verifyCompact(forged, pgCert);
ok(bad.valid === false && bad.payload?.status === 'SENT_FOR_CAPTURE', 'a callback signed with any other key is flagged invalid (payload still shown)');
const none = await verifyCompact(cb, null);
ok(none.valid === null, 'no certificate saved: result is "not checked", not "valid"');

console.log(fails ? `\n${fails} FAILED` : '\nAll PayGlocal checks passed');
process.exit(fails ? 1 : 0);
