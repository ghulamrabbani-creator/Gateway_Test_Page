// R32: stand-alone token inquiry. Sends any value to the gateway as typed, so a wrong, deleted or blocked token can be tested.
import { requireUser, assertEnvAllowed, errorResponse, HttpError } from '@/lib/auth';
import { getToken, pgwTokenValue, mpgsCreds } from '@/lib/mpgs';
import { getInstrumentIdentifier } from '@/lib/cybs';
import { responseInsights } from '@/lib/insights';
import { readToken, tokenVerdict } from '@/lib/tokenState';

export async function POST(req) {
  try {
    const user = requireUser();
    const { env = 'test', gateway, value: raw, convert, version } = await req.json();
    await assertEnvAllowed(user, env);
    if (!['mpgs', 'cybs'].includes(gateway)) throw new HttpError(400, 'Pick MPGS or CYBS.');
    const typed = String(raw ?? '').trim();
    if (!typed) throw new HttpError(400, 'Enter a token value.');
    if (typed.length > 200 || /^\.{1,2}$/.test(typed)) throw new HttpError(400, 'That value cannot be sent in the URL. Use up to 200 characters, not just dots.');
    if (gateway === 'mpgs' && version && !/^\d{2,3}$/.test(String(version))) throw new HttpError(400, 'MPGS API version must be a number, e.g. 80 or 100.');
    const value = gateway === 'mpgs' && convert ? pgwTokenValue(typed) : typed;
    const ref = `INQ-${gateway.toUpperCase()}-${value}`.slice(0, 120);
    const r = gateway === 'mpgs' ? await getToken(env, value, ref, user, version || undefined) : await getInstrumentIdentifier(env, value, ref, user);
    const state = readToken(gateway, r);
    return Response.json({
      ok: r.ok, status: r.status, error: r.error, queried: value, version: gateway === 'mpgs' ? String(version || (await mpgsCreds(env)).version) : null,
      state, verdict: tokenVerdict(state, 'gateway'), verdictNt: tokenVerdict(state, 'nt'), body: r.json,
      insights: responseInsights({ status: r.status, res_body: r.json, error: r.error }),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
