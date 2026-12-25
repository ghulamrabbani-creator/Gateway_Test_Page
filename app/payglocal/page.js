import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { pgSummary } from '@/lib/payglocal';
import PayGlocalClient from '@/components/PayGlocalClient';

export default async function PayGlocal() {
  const user = currentUser();
  if (!user) redirect('/login');
  const sum = await pgSummary();
  const s = sum.settings;
  const { data: orders } = await db().from('orders').select('ref,amount,currency,status,detailed_status,options,created_by,created_at,refunded').eq('route', 'payglocal').order('created_at', { ascending: false }).limit(25);
  const h = headers();
  const base = s.callbackBase || `${h.get('x-forwarded-proto') || 'https'}://${h.get('x-forwarded-host') || h.get('host')}`;
  const ready = sum.privateKeySet && sum.pubcertSet && s.privateKid && s.pubKid;
  return (
    <PayGlocalClient
      mids={[...s.childMids, s.parentMid].filter(Boolean)}
      parentMid={s.parentMid}
      ready={!!ready}
      isAdmin={user.role === 'admin'}
      setup={{ host: s.host, apiPrefix: s.apiPrefix, signAs: s.signAs, kidMidPlace: s.kidMidPlace, kidMidName: s.kidMidName }}
      callbackUrl={`${base}/api/payglocal/callback`}
      webhookUrl={`${base}/api/payglocal/webhook`}
      orders={(orders || []).map((o) => ({ ref: o.ref, amount: o.amount, currency: o.currency, status: o.status, pgStatus: o.detailed_status, mid: o.options?.pg?.mid, gid: o.options?.pg?.gid, refunded: o.refunded, by: o.created_by, at: o.created_at }))}
    />
  );
}
