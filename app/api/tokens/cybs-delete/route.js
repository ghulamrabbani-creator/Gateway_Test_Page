// R31: delete a saved card's TMS instrument identifier at CYBS (DELETE /tms/v1/instrumentidentifiers/{id}), then look it up
// again to record what CYBS reports. The saved card stays in the shop, still payable, so a CIT/MIT on the deleted II can be
// tested. An II is one per card number in the TMS vault: every saved entry for the same card shares it.
import { requireUser, assertEnvAllowed, errorResponse, HttpError, assertOwnsCard } from '@/lib/auth';
import { assertConfirmed } from '@/lib/guard';
import { db } from '@/lib/db';
import { cybsCall, getInstrumentIdentifier } from '@/lib/cybs';
import { responseInsights } from '@/lib/insights';

export async function POST(req) {
  try {
    const user = requireUser();
    const { id, confirmed } = await req.json();
    const { data: t } = await db().from('tokens').select('*').eq('id', Number(id)).maybeSingle();
    assertOwnsCard(user, t);
    if (!t || t.route !== 'cybs' || !t.token_id) throw new HttpError(400, 'Only a CYBS saved card with an instrument identifier can be deleted at CYBS.');
    await assertEnvAllowed(user, t.env);
    assertConfirmed(t.env, confirmed, 'Deleting an instrument identifier');
    const r = await cybsCall({ env: t.env, action: 'Delete instrument identifier', method: 'DELETE', path: `/tms/v1/instrumentidentifiers/${t.token_id}`, orderRef: t.order_ref, user });
    const g = await getInstrumentIdentifier(t.env, t.token_id, t.order_ref, user);
    const at = new Date().toISOString();
    if (r.ok) {
      const scheme = { ...(t.scheme || {}), found: g.ok, deletedAt: at, afterDelete: { status: g.status, state: g.json?.state || null, nt: g.json?.tokenizedCard?.state || null, error: g.json?.errorInformation?.message || g.json?.message || null } };
      // Same card = same II: mark every saved entry that holds it
      await db().from('tokens').update({ scheme, checked_at: at }).eq('route', 'cybs').eq('token_id', t.token_id);
    }
    return Response.json({ ok: r.ok, status: r.status, lookupStatus: g.status, insights: responseInsights({ status: r.status, res_body: r.json, error: r.error }), lookupInsights: responseInsights({ status: g.status, res_body: g.json, error: g.error }) }, { status: r.ok ? 200 : 502 });
  } catch (e) {
    return errorResponse(e);
  }
}
