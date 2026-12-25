// R34: PayGlocal PayCollect (hosted page). Creates our order, sends the signed + encrypted GPI request,
// and hands the browser PayGlocal's redirectUrl (open with GET only, guide v1.1.0 §2 step 5).
import { requireUser, errorResponse, HttpError } from '@/lib/auth';
import { db } from '@/lib/db';
import { getConfig, baseUrlFrom } from '@/lib/config';
import { freeRef } from '@/lib/orders';
import { shortId } from '@/lib/crypto';
import { getPg, pgCall, updatePgOrder, orderStatusFor, PG_ENV } from '@/lib/payglocal';

export async function POST(req) {
  try {
    const user = requireUser();
    const { mid, payload: draft = {}, merchantRef } = await req.json();
    const pg = await getPg();
    if (pg.missing.length) throw new HttpError(400, `PayGlocal is not set up yet: add the ${pg.missing.join(', ')} in Admin → PayGlocal.`);
    const mids = [pg.s.parentMid, ...pg.s.childMids].filter(Boolean);
    if (!mids.includes(mid)) throw new HttpError(400, `MID ${mid} is not in Admin → PayGlocal.`);
    const amount = Math.round(Number(draft?.paymentData?.totalAmount) * 100) / 100;
    if (!(amount > 0)) throw new HttpError(400, 'Amount must be above zero.');
    const currency = String(draft?.paymentData?.txnCurrency || 'AED').toUpperCase();

    const ref = (await freeRef(merchantRef)) || `PG-${shortId()}-${Math.floor(Date.now() / 1000)}`;
    const cfg = await getConfig();
    const base = (pg.s.callbackBase || '').replace(/\/$/, '') || baseUrlFrom(req, cfg);
    // Our reference is both merchantTxnId and merchantUniqueId (must not start with gl-, unique per MID)
    const payload = { ...draft, merchantTxnId: ref, merchantUniqueId: ref, paymentData: { ...(draft.paymentData || {}), totalAmount: amount.toFixed(2), txnCurrency: currency }, merchantCallbackURL: `${base}/api/payglocal/callback` };

    const b = draft.paymentData?.billingData || {};
    const row = {
      ref, env: PG_ENV, route: 'payglocal', operation: 'Pay', amount, currency, status: 'Created',
      customer: { firstName: b.firstName || '', lastName: b.lastName || '', email: b.emailId || draft.shippingData?.emailId || '' },
      options: { pg: { mid, payload } }, created_by: user.user,
    };
    const { error } = await db().from('orders').insert(row);
    if (error) throw error;

    const r = await pgCall(pg, { mid, method: 'POST', path: '/payments/initiate/paycollect', payload, ref, action: 'PayGlocal initiate (PayCollect)', user });
    const j = r.json || {};
    const redirectUrl = j?.data?.redirectUrl || null;
    const st = j.status || (r.ok ? 'CREATED' : 'REQUEST_ERROR');
    await updatePgOrder(row, { status: redirectUrl ? 'Pending' : orderStatusFor(st) || 'Failed', detailed_status: st, geidea_order_id: j.gid || null, last_order: j }, { gid: j.gid || null, redirectUrl, initiateStatus: r.status, reasonCode: j.reasonCode || null });
    return Response.json({ ref, httpStatus: r.status, ok: !!redirectUrl, redirectUrl, response: j, error: r.error || null });
  } catch (e) {
    return errorResponse(e);
  }
}
