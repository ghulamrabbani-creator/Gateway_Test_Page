// R33: read the MCC that MPGS holds for the MID, before any payment. INITIATE_AUTHENTICATION answers with
// order.merchantCategoryCode and amount 0: no authorization, no money. It leaves one unpaid order (MCC-…) at MPGS.
// CYBS returns no MCC on payer authentication (0 of 25 logged calls, 24-Dec), so it is refused here.
import crypto from 'crypto';
import { requireUser, assertEnvAllowed, assertOwnsCard, errorResponse, HttpError } from '@/lib/auth';
import { db } from '@/lib/db';
import { mpgsCall, mpgsCreds, pgwTokenValue } from '@/lib/mpgs';
import { readMcc } from '@/lib/mcc';

// Mastercard's published gateway test number: not a real card. For users without a saved card.
const TEST_CARD = { number: '5123450000000008', expiry: { month: '01', year: '39' } };

export async function POST(req) {
  try {
    const user = requireUser();
    const { env, gateway, cardId } = await req.json();
    await assertEnvAllowed(user, env);
    if (gateway !== 'mpgs') throw new HttpError(400, 'CYBS does not return the MCC, so it can\'t be checked here.');
    const { merchantId } = await mpgsCreds(env);

    let sourceOfFunds = { type: 'CARD', provided: { card: TEST_CARD } };
    if (cardId !== 'test') {
      const { data: t } = await db().from('tokens').select('*').eq('id', Number(cardId) || 0).maybeSingle();
      if (!t?.token_id) throw new HttpError(404, 'That saved card was not found. Pick another one.');
      assertOwnsCard(user, t);
      if (t.env !== env || t.route === 'cybs') throw new HttpError(400, 'Pick a card saved through MPGS or Geidea PGW in this environment.');
      sourceOfFunds = { token: t.route === 'mpgs' ? t.token_id : pgwTokenValue(t.token_id) };
    }

    const ref = `MCC-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${Math.floor(Date.now() / 1000)}`;
    const r = await mpgsCall({
      env, user, orderRef: ref, action: 'MCC check (initiate authentication)', method: 'PUT', path: `/order/${ref}/transaction/MCC-1`,
      body: { apiOperation: 'INITIATE_AUTHENTICATION', authentication: { acceptVersions: '3DS1,3DS2', channel: 'PAYER_BROWSER', purpose: 'PAYMENT_TRANSACTION' }, order: { currency: 'AED' }, sourceOfFunds },
    });
    const found = readMcc(r.json);
    if (!found.mcc) {
      const why = r.json?.error?.explanation || r.json?.error?.cause || r.error || `HTTP ${r.status}`;
      throw new HttpError(502, `MPGS did not return an MCC (${why}). Try another card.`);
    }
    return Response.json({ ...found, env, merchantId, ref, at: new Date().toISOString() });
  } catch (e) { return errorResponse(e); }
}
