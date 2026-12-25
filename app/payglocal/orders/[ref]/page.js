import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { pgOrder } from '@/lib/payglocal';
import { logsFor } from '@/lib/orders';
import { fmtDT } from '@/lib/time';
import Inspector from '@/components/Inspector';
import PgOrderActions from '@/components/PgOrderActions';

const tone = (s) => (s === 'Success' ? 'good' : s === 'Failed' ? 'bad' : 'warn');

export default async function PgOrderPage({ params }) {
  const user = currentUser();
  if (!user) redirect('/login');
  const ref = decodeURIComponent(params.ref);
  const o = await pgOrder(ref);
  if (!o) return <div className="card"><h1>Order not found</h1><p className="sub">{ref}</p><Link href="/payglocal">Back to PayGlocal</Link></div>;
  const pg = o.options?.pg || {};
  const logs = await logsFor(ref);
  const cb = pg.callback;
  return (
    <div>
      <p className="muted" style={{ margin: 0 }}><Link href="/payglocal">PayGlocal</Link> / order</p>
      <h1 className="mono" style={{ fontSize: 22 }}>{o.ref}</h1>
      <div className="grid g2">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}><h2>Order</h2><span className={`pill ${tone(o.status)}`}>{o.detailed_status || o.status}</span></div>
          <div className="kv">
            <div>Amount</div><div>{o.currency} {Number(o.amount).toFixed(2)}{Number(o.refunded) > 0 ? ` · refunded ${Number(o.refunded).toFixed(2)}` : ''}</div>
            <div>MID</div><div className="mono">{pg.mid}</div>
            <div>PayGlocal GID</div><div className="mono">{pg.gid || '—'}</div>
            <div>Initiate</div><div>HTTP {pg.initiateStatus ?? '—'}{pg.reasonCode ? ` · ${pg.reasonCode}` : ''}</div>
            <div>Callback</div><div>{cb ? <>{cb.status || 'no status'} · signature <span className={`pill ${cb.valid === true ? 'good' : cb.valid === false ? 'bad' : 'warn'}`}>{cb.valid === true ? 'valid' : cb.valid === false ? 'invalid' : 'not checked'}</span> · {fmtDT(cb.at)}</> : 'not received yet'}</div>
            <div>Webhook</div><div>{pg.webhook ? `${pg.webhook.status} · ${fmtDT(pg.webhook.at)}` : 'none matched yet'}</div>
            <div>Last Get Status</div><div>{pg.lastStatus ? `${pg.lastStatus} · ${fmtDT(pg.lastStatusAt)}` : '—'}</div>
            <div>Created</div><div>{fmtDT(o.created_at)} · {o.created_by}</div>
          </div>
          {pg.redirectUrl && o.status === 'Pending' && <div className="row" style={{ marginTop: 12 }}><a className="btn" href={pg.redirectUrl}>Open PayGlocal's page again</a></div>}
          {pg.refunds?.length > 0 && (
            <>
              <h3>Refunds</h3>
              <table><thead><tr><th>When</th><th>Type</th><th>Amount</th><th>merchantUniqueId</th><th>Result</th></tr></thead>
                <tbody>{pg.refunds.map((r) => <tr key={r.uid}><td className="muted">{fmtDT(r.at)}</td><td>{r.type === 'P' ? 'Partial' : 'Full'}</td><td>{Number(r.amount).toFixed(2)}</td><td className="mono">{r.uid}</td><td>HTTP {r.httpStatus} · {r.status || '—'}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </div>
        <PgOrderActions refId={o.ref} amount={Number(o.amount)} refunded={Number(o.refunded || 0)} hasGid={!!pg.gid} />
      </div>
      <h2>API calls and messages</h2>
      <p className="sub">Requests show the plain payload before encryption, with the JWE and JWS headers. Callbacks and webhooks show what PayGlocal sent and whether the signature checked out.</p>
      <Inspector logs={logs} openFirst />
    </div>
  );
}
