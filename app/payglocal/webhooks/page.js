import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { pgSummary } from '@/lib/payglocal';
import Inspector from '@/components/Inspector';

export default async function PgWebhooks() {
  const user = currentUser();
  if (!user) redirect('/login');
  const { settings: s, webhookCertSet } = await pgSummary();
  const { data } = await db().from('api_logs').select('*').eq('action', 'PayGlocal webhook (received)').order('created_at', { ascending: false }).limit(50);
  const h = headers();
  const base = s.callbackBase || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}`;
  return (
    <div>
      <h1>PayGlocal webhooks</h1>
      <p className="sub">Every delivery as received: headers, body, and whether a JWS signature was found and checked. PayGlocal support sets the URL on each transacting MID.</p>
      <div className="card">
        <div className="kv mono" style={{ fontSize: 13 }}><div>Webhook URL</div><div>{base}/api/payglocal/webhook</div></div>
        {!webhookCertSet && <p className="hint">No Webhook JWS key saved: signatures are checked with the PayGlocal certificate only. Download the active key from GCC → Key Management → Webhook JWS Keys and paste it in Admin → PayGlocal.</p>}
      </div>
      <Inspector logs={data || []} openFirst />
    </div>
  );
}
