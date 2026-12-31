// MPGS direct, 3DS. step "initiate": INITIATE_AUTHENTICATION (returns the ACS method HTML for the browser to run).
// step "authenticate": AUTHENTICATE_PAYER (frictionless result, or challenge HTML that ends at /api/mpgs/3ds-return).
import { requireUser, assertEnvAllowed, errorResponse, HttpError } from '@/lib/auth';
import { getConfig, baseUrlFrom } from '@/lib/config';
import { getOrderRow } from '@/lib/orders';
import { initiateAuth, authenticatePayer, verifyToken, patchMpgs, clientIp } from '@/lib/mpgs';
import { assertTokenChecked } from '@/lib/tokenCheck';
import { replayOf } from '@/lib/pgwReplay';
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
      // R36: PGW goes on after this VERIFY whatever it says, so the replay does too; the answer is in the API log
      if (replay && replay.verify !== 'none') await verifyToken({ env: row.env, order: row, token, when: 'before 3DS', user });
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
