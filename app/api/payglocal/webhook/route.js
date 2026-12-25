// R34: PayGlocal webhook receiver (payglocal.in/docs/merchant/webhooks: JSON POST, answer 200 at once).
// Open route. Records headers and body exactly as received and tries to verify any JWS it finds, in a header
// or as the body, with the Webhook JWS key (Admin → PayGlocal) and with the PayGlocal certificate.
import { getPg, logInbound, pgOrder, updatePgOrder, orderStatusFor } from '@/lib/payglocal';
import { verifyCompact } from '@/lib/pgCrypto';

export const dynamic = 'force-dynamic';
const looksJws = (v) => /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+$/.test(String(v || '').trim());

export async function POST(req) {
  const raw = await req.text();
  const headers = Object.fromEntries([...req.headers.entries()].filter(([k]) => !['cookie', 'authorization'].includes(k)));
  let body = null;
  try { body = JSON.parse(raw); } catch { body = raw; }
  const pg = await getPg().catch(() => null);
  const candidates = [...Object.entries(headers).filter(([, v]) => looksJws(v)).map(([k, v]) => [`header ${k}`, v]), ...(typeof body === 'string' && looksJws(body) ? [['body', body]] : [])];
  const checks = [];
  for (const [where, tok] of candidates) {
    for (const [keyName, key] of [['Webhook JWS key', pg?.webhookKey], ['PayGlocal certificate', pg?.pubKey]]) {
      if (!key) continue;
      const v = await verifyCompact(tok, key);
      checks.push({ where, key: keyName, valid: v.valid, kid: v.header?.kid || null, note: v.note || null, payload: v.valid ? v.payload : undefined });
      if (v.valid) break;
    }
  }
  const data = typeof body === 'object' && body ? body : checks.find((c) => c.valid)?.payload || {};
  const ref = data.merchantTxnId || data.merchantUniqueId || null;
  await logInbound(ref, 'PayGlocal webhook (received)', 'WEBHOOK', '/api/payglocal/webhook', headers, { body, signatureChecks: checks.length ? checks : 'No JWS found in the headers or body' });
  const row = ref ? await pgOrder(ref).catch(() => null) : null;
  if (row && data.status) await updatePgOrder(row, { status: orderStatusFor(data.status) || row.status, detailed_status: data.status }, { webhook: { at: new Date().toISOString(), status: data.status } }).catch(() => {});
  return new Response('OK', { status: 200 });
}
