// R34: Get Status (guide v1.1.0 §8): GET {prefix}/payments/{gid or merchantUniqueId}/status/
import { requireUser, errorResponse, HttpError } from '@/lib/auth';
import { getPg, pgCall, pgOrder, updatePgOrder, orderStatusFor } from '@/lib/payglocal';

export async function POST(req, { params }) {
  try {
    const user = requireUser();
    const row = await pgOrder(decodeURIComponent(params.ref));
    if (!row) throw new HttpError(404, 'Order not found');
    const { by = 'gid', statusDigest } = await req.json().catch(() => ({}));
    const pg = await getPg();
    if (pg.missing.length) throw new HttpError(400, `Missing in Admin → PayGlocal: ${pg.missing.join(', ')}`);
    if (statusDigest) pg.s = { ...pg.s, statusDigest }; // try another signing input for this one call
    const id = by === 'uid' ? row.ref : row.options?.pg?.gid;
    if (!id) throw new HttpError(400, 'No PayGlocal GID on this order yet. Try "by merchantUniqueId".');
    const r = await pgCall(pg, { mid: row.options.pg.mid, method: 'GET', path: `/payments/${encodeURIComponent(id)}/status/`, ref: row.ref, action: `PayGlocal Get Status (${by === 'uid' ? 'merchantUniqueId' : 'GID'}, signs ${pg.s.statusDigest})`, user });
    const st = r.json?.data?.status || r.json?.status;
    if (r.ok && st) await updatePgOrder(row, { status: orderStatusFor(st) || row.status, detailed_status: st, last_order: r.json }, { lastStatus: st, lastStatusAt: new Date().toISOString() });
    return Response.json({ httpStatus: r.status, response: r.json, error: r.error || null });
  } catch (e) {
    return errorResponse(e);
  }
}
