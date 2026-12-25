// R34: Refund (guide v1.1.0 §7): POST {prefix}/payments/{gid}/refund, refundType F or P (P carries paymentData.totalAmount)
import { requireUser, errorResponse, HttpError } from '@/lib/auth';
import { getPg, pgCall, pgOrder, updatePgOrder } from '@/lib/payglocal';

export async function POST(req, { params }) {
  try {
    const user = requireUser();
    const row = await pgOrder(decodeURIComponent(params.ref));
    if (!row) throw new HttpError(404, 'Order not found');
    const gid = row.options?.pg?.gid;
    if (!gid) throw new HttpError(400, 'No PayGlocal GID on this order.');
    const { type = 'F', amount, notes = '', omitDescriptor = false } = await req.json().catch(() => ({}));
    const pg = await getPg();
    if (pg.missing.length) throw new HttpError(400, `Missing in Admin → PayGlocal: ${pg.missing.join(', ')}`);
    const refunds = row.options?.pg?.refunds || [];
    const amt = type === 'P' ? Math.round(Number(amount) * 100) / 100 : Number(row.amount);
    if (type === 'P' && !(amt > 0)) throw new HttpError(400, 'Partial refund needs an amount above zero.');
    const payload = { merchantTxnId: row.ref, merchantUniqueId: `${row.ref}-R${refunds.length + 1}`, refundType: type === 'P' ? 'P' : 'F' };
    if (!omitDescriptor) payload.merchantDescriptor = { notes: notes || `Refund ${refunds.length + 1} of ${row.ref}` };
    if (type === 'P') payload.paymentData = { totalAmount: amt.toFixed(2) };
    const r = await pgCall(pg, { mid: row.options.pg.mid, method: 'POST', path: `/payments/${encodeURIComponent(gid)}/refund`, payload, ref: row.ref, action: `PayGlocal refund (${type === 'P' ? 'partial' : 'full'})`, user });
    const st = r.json?.status || null;
    const entry = { at: new Date().toISOString(), type, amount: amt, uid: payload.merchantUniqueId, httpStatus: r.status, status: st, gid: r.json?.gid || null };
    const okRefund = st === 'SENT_FOR_REFUND';
    await updatePgOrder(row, okRefund ? { refunded: Number(row.refunded || 0) + amt, detailed_status: st } : {}, { refunds: [...refunds, entry] });
    return Response.json({ httpStatus: r.status, response: r.json, error: r.error || null });
  } catch (e) {
    return errorResponse(e);
  }
}
