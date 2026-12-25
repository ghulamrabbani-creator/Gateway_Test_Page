// R34: Home. One tile per integration; card testing moved to /transaction unchanged.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { fmtDT } from '@/lib/time';

async function lastOrder(routes) {
  const { data } = await db().from('orders').select('ref,created_at,status').in('route', routes).order('created_at', { ascending: false }).limit(1);
  return data?.[0] || null;
}

export default async function Home() {
  const user = currentUser();
  if (!user) redirect('/login');
  const [cards, pg] = await Promise.all([lastOrder(['geidea', 'mpgs', 'cybs']), lastOrder(['payglocal'])]);
  const last = (o) => (o ? `Last order ${fmtDT(o.created_at)}, ${o.status}` : 'No orders yet');
  return (
    <div>
      <h1>What are you testing?</h1>
      <p className="sub">Each integration has its own pages. Switch at any time with the selector in the header.</p>
      <div className="tiles">
        <Link href="/transaction" className="tile">
          <span className="tag">Cards</span>
          <h2>Card payments</h2>
          <p>Sale, pre-auth, saved cards, CIT and MIT, 3DS, refunds. Network tokens and MCC check.</p>
          <p style={{ fontSize: 12 }}>{last(cards)}</p>
          <div className="chips"><span>Geidea PGW</span><span>MPGS direct</span><span>CYBS direct</span></div>
          <span className="go">Open card testing →</span>
        </Link>
        <Link href="/payglocal" className="tile">
          <span className="tag">PayGlocal · UAT</span>
          <h2>PayGlocal (INReach)</h2>
          <p>Hosted checkout for Indian payment methods: start a payment, follow the redirect, check the callback, Get Status, refunds and webhooks.</p>
          <p style={{ fontSize: 12 }}>{last(pg)}</p>
          <div className="chips"><span>UPI</span><span>Net banking</span><span>Indian cards</span></div>
          <span className="go">Open PayGlocal →</span>
        </Link>
        <div className="tile later">
          <span className="tag">Later</span>
          <h2>Next integrations</h2>
          <p>Pay by Crypto (Zand) and Pay by Bank get their own tile here when they are built.</p>
        </div>
      </div>
    </div>
  );
}
