// MPGS direct, 3DS. step "initiate": INITIATE_AUTHENTICATION (returns the ACS method HTML for the browser to run).
// step "authenticate": AUTHENTICATE_PAYER (frictionless result, or challenge HTML that ends at /api/mpgs/3ds-return).
import { requireUser, assertEnvAllowed, errorResponse, HttpError } from '@/lib/auth';
import { getConfig, baseUrlFrom } from '@/lib/config';
import { db } from '@/lib/db';
import { getOrderRow } from '@/lib/orders';
import { initiateAuth, authenticatePayer, verifyToken, patchMpgs, clientIp } from '@/lib/mpgs';
import { assertTokenChecked } from '@/lib/tokenCheck';
import { replayOf, verifyBefore3ds, verifyStops } from '@/lib/pgwReplay';
import { responseInsights } from '@/lib/insights';

export async function POST(req, { params }) {
  try {
    const user = requireUser();
    const row = await getOrderRow(decodeURIComponent(params.ref));
    if (!row || row.route !== 'mpgs') throw new HttpError(404, 'MPGS order not found');
    await assertEnvAllowed(user, row.env);
    const { step, browser } = await req.json();
    const m = row.options?.mpgs || {};
    assertTokenChecked(row, m.savedToken);
    const token = m.savedToken || undefined;
    const agreement = row.agreement_id ? { id: row.agreement_id, type: String(row.agreement_type || 'Unscheduled').toUpperCase() } : undefined;

    const replay = replayOf(row.options, token);

    if (step === 'initiate') {
      // R36: the 'as PGW' presets go on whatever this VERIFY says. R37: presets D to F stop unless the issuer accepts the card.
      if (verifyBefore3ds(replay)) {
        const v = await verifyToken({ env: row.env, order: row, token, when: 'before 3DS', replay, user });
        if (verifyStops(replay) && !(v.ok && v.json?.response?.gatewayCode === 'APPROVED')) {
          const answered = !!v.json?.response?.gatewayCode;
          const code = v.json?.response?.acquirerCode;
          await db().from('orders').update({ status: 'Failed', detailed_status: answered ? 'CardNotVerified' : 'CardVerifyFailed' }).eq('ref', row.ref);
          return Response.json({ ref: row.ref, error: `Stopped before 3-D Secure. ${answered ? `The card did not pass VERIFY (${v.json.response.gatewayCode}${code ? `, issuer code ${code}` : ''}).` : `VERIFY gave no usable answer (${v.json?.error?.explanation || v.error || `HTTP ${v.status}`}).`} Nothing was charged.`, insights: responseInsights({ status: v.status, res_body: v.json, error: v.error }) }, { status: 409 });
        }
      }
      const authTxnId = `3DS-${Date.now().toString(36)}`;
      await patchMpgs(row.ref, { authTxnId, authResult: null });
      const r = await initiateAuth({ env: row.env, order: row, authTxnId, sessionId: m.sessionId, token, agreement, replay, user });
      const rec = r.json?.response?.gatewayRecommendation;
      await patchMpgs(row.ref, { initiate: { result: r.json?.result, recommendation: rec, gatewayCode: r.json?.response?.gatewayCode, version: r.json?.authentication?.version } });
      return Response.json({ ok: r.ok, recommendation: rec, html: r.json?.authentication?.redirect?.html || '', methodSupported: r.json?.authentication?.['3ds2']?.methodSupported, insights: responseInsights({ status: r.status, res_body: r.json, error: r.error }) });
    }

    if (step === 'authenticate') {
      if (!m.authTxnId) throw new HttpError(400, 'Run initiate first.');
      const redirectResponseUrl = `${baseUrlFrom(req, await getConfig())}/api/mpgs/3ds-return?ref=${encodeURIComponent(row.ref)}&n=${m.nonce}`;
      const r = await authenticatePayer({ env: row.env, order: row, authTxnId: m.authTxnId, sessionId: m.sessionId, token, agreement, redirectResponseUrl, browser, ip: clientIp(req), replay, user });
      const authStatus = r.json?.transaction?.authenticationStatus || r.json?.order?.authenticationStatus;
      const rec = r.json?.response?.gatewayRecommendation;
      const challenge = authStatus === 'AUTHENTICATION_PENDING';
      await patchMpgs(row.ref, { authResult: challenge ? null : { status: authStatus, recommendation: rec, source: 'frictionless' } });
      return Response.json({ ok: r.ok, challenge, authStatus, recommendation: rec, html: challenge ? r.json?.authentication?.redirect?.html || '' : '', insights: responseInsights({ status: r.status, res_body: r.json, error: r.error }) });
    }
    throw new HttpError(400, 'Unknown step');
  } catch (e) {
    return errorResponse(e);
  }
}
