// R32: token inquiry before authentication / payment (saved-token CIT and MIT on the direct routes).
// settings.tokenCheck: 'off' (default, flow as before) | 'stop' (do not go on unless the token is active) | 'observe' (ask, record, go on anyway)
// settings.tokenCheckRule: 'gateway' (PGW rule) | 'nt' (network token too; on MPGS the inquiry then uses v100)
import { db } from './db';
import { HttpError } from './auth';
import { getToken } from './mpgs';
import { getInstrumentIdentifier } from './cybs';
import { responseInsights } from './insights';
import { readToken, tokenVerdict, NT_VERSION } from './tokenState';

export const checkMode = (s) => (['stop', 'observe'].includes(s?.tokenCheck) ? s.tokenCheck : 'off');

// row: the order row (already inserted). Records the result on the order; in 'stop' mode a bad token fails the order.
export async function runTokenCheck({ row, token, mode, rule: ruleIn, user }) {
  const rule = ruleIn === 'nt' ? 'nt' : 'gateway';
  const r = row.route === 'cybs'
    ? await getInstrumentIdentifier(row.env, token, row.ref, user)
    : await getToken(row.env, token, row.ref, user, rule === 'nt' ? NT_VERSION : undefined);
  const state = readToken(row.route, r);
  const verdict = tokenVerdict(state, rule);
  const blocked = mode === 'stop' && !verdict.ok;
  const result = { ...state, ...verdict, rule, mode, blocked, at: new Date().toISOString() };
  const { data: cur } = await db().from('orders').select('options').eq('ref', row.ref).maybeSingle();
  const patch = { options: { ...(cur?.options || row.options || {}), tokenCheckResult: result }, updated_at: result.at };
  if (blocked) Object.assign(patch, { status: 'Failed', detailed_status: verdict.code === 'CHECK_FAILED' ? 'TokenCheckFailed' : 'TokenNotActive' });
  const { error } = await db().from('orders').update(patch).eq('ref', row.ref);
  if (error) throw error;
  return { result, blocked, insights: responseInsights({ status: r.status, res_body: r.json, error: r.error }) };
}

export const blockedMessage = (result, what) => `Stopped before ${what}. ${result.text} Nothing was sent for payment.`;

// Server-side guard: in 'stop' mode the 3DS and payment routes refuse an order whose token was not checked or not active.
export function assertTokenChecked(row, savedToken) {
  if (!savedToken || checkMode(row.options) !== 'stop') return;
  const r = row.options?.tokenCheckResult;
  if (!r) throw new HttpError(409, 'Token inquiry is on for this order but has not run yet.');
  if (!r.ok) throw new HttpError(409, `Token inquiry stopped this order. ${r.text}`);
}
