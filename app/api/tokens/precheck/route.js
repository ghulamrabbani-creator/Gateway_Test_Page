// R32: token inquiry on an order created with a saved token, before its authentication starts.
import { requireUser, assertEnvAllowed, errorResponse, HttpError } from '@/lib/auth';
import { getOrderRow } from '@/lib/orders';
import { runTokenCheck, checkMode, blockedMessage } from '@/lib/tokenCheck';

export async function POST(req) {
  try {
    const user = requireUser();
    const { ref } = await req.json();
    const row = await getOrderRow(String(ref || ''));
    if (!row || !['mpgs', 'cybs'].includes(row.route)) throw new HttpError(404, 'Direct order not found');
    await assertEnvAllowed(user, row.env);
    const token = row.route === 'cybs' ? row.options?.cybs?.savedIi : row.options?.mpgs?.savedToken;
    if (!token) throw new HttpError(400, 'This order does not pay with a saved token.');
    const mode = checkMode(row.options);
    if (mode === 'off') throw new HttpError(400, 'Token inquiry is off for this order.');
    const { result, blocked, insights } = await runTokenCheck({ row, token, mode, rule: row.options?.tokenCheckRule, user });
    return Response.json({ ref: row.ref, result, blocked, insights, ...(blocked ? { error: blockedMessage(result, 'authentication') } : {}) }, { status: blocked ? 409 : 200 });
  } catch (e) {
    return errorResponse(e);
  }
}
