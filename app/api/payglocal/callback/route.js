// R34: PayGlocal sends the browser back here with POST form parameter x-gl-token (guide v1.1.0 §2 step 6).
// Open route (no session cookie on a cross-site POST). We verify the token with PayGlocal's certificate,
// record it, confirm with Get Status, then send the browser to the order page.
import { getPg, logInbound, pgOrder, updatePgOrder, orderStatusFor, pgCall } from '@/lib/payglocal';
import { verifyCompact } from '@/lib/pgCrypto';

export const dynamic = 'force-dynamic';

async function handle(req, token) {
  const pg = await getPg().catch(() => null);
  const v = token ? await verifyCompact(token, pg?.pubKey) : { valid: null, header: null, payload: null, note: 'No x-gl-token received' };
  const p = v.payload || {};
  const ref = p.merchantUniqueId || p.merchantTxnId || new URL(req.url).searchParams.get('ref') || null;
  await logInbound(ref, 'PayGlocal callback (browser)', 'BROWSER', '/api/payglocal/callback', null, { signature: v.valid === true ? 'valid (PayGlocal certificate)' : v.valid === false ? `INVALID: ${v.note}` : v.note, header: v.header, payload: v.payload });
  const row = ref ? await pgOrder(ref) : null;
  if (row) {
    let cur = await updatePgOrder(row, v.valid === false ? { detailed_status: `${row.detailed_status || ''} (callback signature invalid)` } : { status: orderStatusFor(p.status) || row.status, detailed_status: p.status || row.detailed_status }, { callback: { at: new Date().toISOString(), valid: v.valid, status: p.status || null, gid: p.gid || null } });
    const gid = cur.options?.pg?.gid || p.gid;
    // Guide: if token validation fails, call Get Status. We always call it, so both answers sit side by side.
    if (gid && pg && !pg.missing.length) {
      const r = await pgCall(pg, { mid: cur.options.pg.mid, method: 'GET', path: `/payments/${encodeURIComponent(gid)}/status/`, ref: row.ref, action: 'PayGlocal Get Status (after callback)', user: { user: 'payglocal' } });
      const st = r.json?.data?.status || r.json?.status;
      if (r.ok && st) await updatePgOrder(cur, { status: orderStatusFor(st) || cur.status, detailed_status: st, last_order: r.json }, { lastStatus: st, lastStatusAt: new Date().toISOString() });
    }
  }
  const to = new URL(row ? `/payglocal/orders/${encodeURIComponent(row.ref)}` : '/payglocal', req.url);
  return Response.redirect(to, 303);
}

export async function POST(req) {
  let token = null;
  try {
    const ct = req.headers.get('content-type') || '';
    if (ct.includes('form')) token = (await req.formData()).get('x-gl-token');
    else { const t = await req.text(); token = new URLSearchParams(t).get('x-gl-token') || (t.split('.').length === 3 ? t.trim() : null); }
  } catch {}
  return handle(req, token ? String(token) : null);
}

export async function GET(req) {
  return handle(req, new URL(req.url).searchParams.get('x-gl-token'));
}
