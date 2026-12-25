// R34: Admin → PayGlocal. Settings are stored as given; the private key is encrypted; certificates are public.
import { requireUser, errorResponse, HttpError } from '@/lib/auth';
import { savePg, PG_DEFAULTS } from '@/lib/payglocal';

const PLACES = ['both', 'http', 'jws', 'off'];
const DIGESTS = ['path', 'url', 'empty'];

export async function POST(req) {
  try {
    requireUser('admin');
    const b = await req.json();
    const s = b.settings || {};
    const settings = {
      host: String(s.host || PG_DEFAULTS.host).trim().replace(/\/$/, ''),
      apiPrefix: '/' + String(s.apiPrefix || PG_DEFAULTS.apiPrefix).trim().replace(/^\/+|\/+$/g, ''),
      parentMid: String(s.parentMid || '').trim(),
      childMids: String(Array.isArray(s.childMids) ? s.childMids.join(',') : s.childMids || '').split(',').map((x) => x.trim()).filter(Boolean),
      privateKid: String(s.privateKid || '').trim(),
      pubKid: String(s.pubKid || '').trim(),
      signAs: s.signAs === 'parent' ? 'parent' : 'child',
      kidMidName: String(s.kidMidName || PG_DEFAULTS.kidMidName).trim(),
      kidMidPlace: PLACES.includes(s.kidMidPlace) ? s.kidMidPlace : 'both',
      statusDigest: DIGESTS.includes(s.statusDigest) ? s.statusDigest : 'path',
      callbackBase: String(s.callbackBase || '').trim().replace(/\/$/, ''),
    };
    if (!/^https:\/\//.test(settings.host)) throw new HttpError(400, 'Host must start with https://');
    try {
      await savePg({ settings, privateKey: b.privateKey || '', pubcert: b.pubcert || '', webhookCert: b.webhookCert || '' });
    } catch (e) {
      if (e.code === 'ERR_OSSL_UNSUPPORTED' || /PEM|DECODER|asn1|key/i.test(e.message || '')) throw new HttpError(400, `Could not read the key or certificate: paste the whole file, including the BEGIN and END lines. (${e.message})`);
      throw e;
    }
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
