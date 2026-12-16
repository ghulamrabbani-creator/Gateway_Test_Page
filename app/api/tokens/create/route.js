// R32: create a gateway token on its own, no payment. The card is typed into the gateway's hosted fields, never here.
//  start  → an order row (operation SaveCard, amount 0) + saved-card row, and a Hosted Session (MPGS) or capture context (CYBS)
//  finish → MPGS: PUT /token/{value} or POST /token from the session.
//           CYBS: POST /tms/v2/tokenize (no authorization), or a zero-amount check with TOKEN_CREATE.
//           Then one inquiry on the new token, so its state right after creation is on record.
import { requireUser, assertEnvAllowed, errorResponse, HttpError } from '@/lib/auth';
import { getConfig, baseUrlFrom } from '@/lib/config';
import { db } from '@/lib/db';
import { getOrderRow } from '@/lib/orders';
import { mpgsCreds, createSession, sessionJsUrl, tokenizeSession, getToken, cardFromMpgs } from '@/lib/mpgs';
import { cybsCreds, captureContext, tokenizeCard, payment, paymentInfo, getInstrumentIdentifier } from '@/lib/cybs';
import { responseInsights } from '@/lib/insights';
import { readToken } from '@/lib/tokenState';
import { shortId } from '@/lib/crypto';

const insightsOf = (r) => responseInsights({ status: r.status, res_body: r.json, error: r.error });

export async function POST(req) {
  try {
    const user = requireUser();
    const body = await req.json();
    if (body.step === 'start') return await start(req, body, user);
    if (body.step === 'finish') return await finish(body, user);
    throw new HttpError(400, 'Unknown step');
  } catch (e) {
    return errorResponse(e);
  }
}

async function start(req, { env = 'test', gateway, currency = 'AED', tokenValue, method, skipDm, customer }, user) {
  await assertEnvAllowed(user, env);
  if (!['mpgs', 'cybs'].includes(gateway)) throw new HttpError(400, 'Pick MPGS or CYBS.');
  const mpgs = gateway === 'mpgs';
  const c = mpgs ? await mpgsCreds(env) : await cybsCreds(env);
  const ref = `${mpgs ? 'MPTOK' : 'CYTOK'}-${shortId()}-${Math.floor(Date.now() / 1000)}`;
  const options = mpgs
    ? { standalone: true, saveCard: 'cit', mpgsTokenValue: tokenValue === 'mpgs' ? 'mpgs' : 'geidea', mpgs: { merchantId: c.merchantId, version: c.version } }
    : { standalone: true, saveCard: 'cit', cybsTokenMethod: method === 'verify' ? 'verify' : 'tms', cybsSkipDm: !!skipDm, cybs: { merchantId: c.merchantId, txns: [] } };
  const { error } = await db().from('orders').insert({ ref, env, route: gateway, operation: 'SaveCard', amount: 0, currency, customer: customer || null, options, created_by: user.user });
  if (error) throw error;
  const { error: te } = await db().from('tokens').insert({ env, route: gateway, usage: 'CIT', source: 'standalone', order_ref: ref, created_by: user.user });
  if (te) throw te;
  const r = mpgs ? await createSession(env, ref, user) : await captureContext(env, ref, req.headers.get('origin') || baseUrlFrom(req, await getConfig()), user);
  const key = mpgs ? r.json?.session?.id : r.json?.jwt;
  if (!r.ok || !key) {
    await db().from('orders').update({ status: 'SessionFailed' }).eq('ref', ref);
    await db().from('tokens').update({ status: 'FAILED', note: 'The card form could not be started, so no token was created.' }).eq('order_ref', ref);
    return Response.json({ error: mpgs ? 'MPGS Create Session failed' : 'CYBS capture context failed', ref, insights: insightsOf(r) }, { status: 502 });
  }
  if (mpgs) options.mpgs.sessionId = key;
  await db().from('orders').update({ status: 'SessionCreated', options, ...(mpgs ? { session_id: key } : {}) }).eq('ref', ref);
  return Response.json(mpgs ? { ref, tokenOnly: true, sessionId: key, sessionJs: sessionJsUrl(c) } : { ref, tokenOnly: true, captureContext: key });
}

async function finish({ ref, transientToken, expiry }, user) {
  const row = await getOrderRow(String(ref || ''));
  if (!row || !row.options?.standalone || !['mpgs', 'cybs'].includes(row.route)) throw new HttpError(404, 'Token creation not found');
  if (row.created_by !== user.user && user.role !== 'admin') throw new HttpError(403, `Started by ${row.created_by}.`);
  await assertEnvAllowed(user, row.env);
  if (row.token_id) throw new HttpError(409, `This run already created token ${row.token_id}. Start a new one.`);
  const s = row.options;
  let r, token, look, patch;
  if (row.route === 'mpgs') {
    r = await tokenizeSession(row.env, s.mpgs?.sessionId, row.ref, user, s.mpgsTokenValue);
    token = r.ok ? r.json?.token : null;
    if (token) {
      look = await getToken(row.env, token, row.ref, user);
      const g = look.ok ? look.json : r.json;
      patch = { card: cardFromMpgs(g), scheme: { ...(g.schemeToken || {}), repositoryId: g.repositoryId || null, status: g.schemeToken?.status || g.status, value: token, found: true } };
    }
  } else {
    if (!transientToken) throw new HttpError(400, 'No transient token from the card form.');
    r = s.cybsTokenMethod === 'verify'
      ? await payment({ env: row.env, row: { ...row, amount: 0 }, funds: paymentInfo({ transientToken }), capture: false, actions: s.cybsSkipDm ? ['DECISION_SKIP'] : [], cof: { type: 'customer', credentialStoredOnFile: true }, saveCard: true, customer: row.customer || undefined, user, action: 'Create token: zero-amount check + TOKEN_CREATE' })
      : await tokenizeCard(row.env, transientToken, row.ref, user);
    const part = (r.json?.responses || []).find((x) => x.resource === 'instrumentIdentifier');
    token = r.ok ? r.json?.tokenInformation?.instrumentIdentifier?.id || (part && !(part.httpStatus >= 400) ? part.id : null) : null;
    if (token) {
      look = await getInstrumentIdentifier(row.env, token, row.ref, user);
      const g = look.json || {};
      const tc = g.tokenizedCard;
      const type = String(tc?.type || '').toLowerCase();
      patch = {
        card: { brand: type ? type.toUpperCase() : null, masked: g.card?.number || null, expiry: expiry || null },
        scheme: { found: look.ok, value: token, provider: type ? { visa: 'VTS', mastercard: 'MDES' }[type] || type : null, status: tc?.state || null, number: tc?.number || null, repositoryId: 'CYBS TMS', iiState: g.state || null },
      };
      // The zero-amount check returns a network transaction ID, which an MIT needs; the tokenize API has none
      const ntid = r.json?.processorInformation?.networkTransactionId;
      if (ntid) Object.assign(patch, { usage: 'CIT+MIT', agreement_id: ntid, agreement_type: 'NTID' });
    }
  }
  const why = r.json?.error?.explanation || r.json?.errorInformation?.message || r.json?.responses?.flatMap((x) => x.errors || []).map((x) => x.message || x.type).filter(Boolean).join(' · ') || r.json?.message || r.error || `HTTP ${r.status}, no token in the response`;
  const now = new Date().toISOString();
  const { error } = await db().from('tokens').update(token ? { ...patch, token_id: token, status: 'ACTIVE', checked_at: now, note: 'Created on its own, without a payment.' } : { status: 'FAILED', note: `Token not created: ${why}` }).eq('order_ref', row.ref);
  if (error) throw error;
  await db().from('orders').update({ status: token ? 'Success' : 'Failed', detailed_status: token ? 'TokenCreated' : 'TokenNotCreated', token_id: token || null, last_order: r.json, updated_at: now }).eq('ref', row.ref);
  if (!token) return Response.json({ error: `Token not created: ${why}`, ref: row.ref, insights: insightsOf(r) }, { status: 502 });
  return Response.json({ ref: row.ref, token, state: readToken(row.route, look), insights: insightsOf(look) });
}
