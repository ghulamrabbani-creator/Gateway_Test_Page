import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { getOrderRow, logsFor } from '@/lib/orders';
import { orderInsights, mpgsInsights, cybsInsights } from '@/lib/insights';
import Insights from '@/components/Insights';
import Inspector from '@/components/Inspector';
import OrderActions from '@/components/OrderActions';
import MpgsCheck from '@/components/MpgsCheck';
import { db } from '@/lib/db';
import { fmtDT } from '@/lib/time';

export default async function OrderPage({ params }) {
  const user = currentUser();
  if (!user) redirect('/login');
  const row = await getOrderRow(decodeURIComponent(params.ref));
  if (!row) return <div className="card"><h1>Order not found</h1></div>;
  const logs = await logsFor(row.ref);
  const o = row.last_order;
  // R21: the saved card this order created or used, and who owns it (orders are visible to everyone)
  const { data: saved } = await db().from('tokens').select('id,token_id,card,created_by,order_ref,status').eq('order_ref', row.ref).maybeSingle();
  const used = !saved && row.token_id ? (await db().from('tokens').select('id,token_id,card,created_by,order_ref,status').eq('token_id', row.token_id).limit(1)).data?.[0] : null;
  const sc = saved || used;
  const mpgs = row.route === 'mpgs';
  const m = row.options?.mpgs || {};
  const cybs = row.route === 'cybs';
  const cy = row.options?.cybs || {};
  const authorized = cybs ? (['Authorized', 'Paid', 'Refunded', 'PartiallyRefunded'].includes(row.detailed_status) ? Number(row.amount) : 0) : Number(o?.totalAuthorizedAmount ?? 0);
  const captured = Number(row.captured || 0);
  const refunded = Number(row.refunded || 0);
  return (
    <div>
      <p><Link href="/orders">← Orders</Link></p>
      <h1 className="mono">{row.ref}</h1>
      <p className="sub">{row.currency} {Number(row.amount).toFixed(2)} · {row.operation === 'Pay' ? 'Sale' : row.operation === 'SaveCard' ? 'Token creation, no payment' : 'Pre-authorization'} · {row.env} · created {fmtDT(row.created_at)} by {row.created_by}</p>
      {cybs && <div className="msg warn">CYBS direct order (MID {cy.merchantId || '—'}): it was sent straight to CyberSource, so PGW has no order for it and does not federate it to APEX.</div>}
      {mpgs && <div className="msg warn">MPGS direct order (MID {m.merchantId || '—'}, API v{m.version || '—'}): it was sent straight to MPGS, so PGW has no order for it and does not federate it to APEX.</div>}
      {row.options?.external && <div className="msg warn">Imported with Order lookup: this order was not created by this shop{row.options.importedFrom ? ` (its callback goes to ${row.options.importedFrom})` : ''}. Actions here still act on the real order.</div>}
      <div className="grid g2">
        <div className="card">
          <h2>Summary</h2>
          <div className="kv">
            <div>Status</div><div>{row.detailed_status || row.status}</div>
            {cybs ? (<>
              <div>Route</div><div>CYBS direct</div>
              <div>CYBS payment ID</div><div className="mono">{cy.paymentId || '—'}</div>
              <div>Network txn ID</div><div className="mono">{o?.processorInformation?.networkTransactionId || '—'}</div>
              <div>Transactions</div><div className="mono" style={{ fontSize: 12 }}>{(cy.txns || []).map((t) => `${t.kind} ${t.status}${t.id ? ` ${t.id}` : ''}`).join(' · ') || '—'}</div>
            </>) : mpgs ? (<>
              <div>Route</div><div>MPGS direct</div>
              <div>MPGS order ID</div><div className="mono">{row.ref}</div>
              <div>MPGS status</div><div className="mono">{o?.status || '—'}</div>
              <div>Hosted session</div><div className="mono">{row.session_id || '—'}</div>
              {m.authTxnId && (<><div>3DS transaction</div><div className="mono">{m.authTxnId}</div></>)}
            </>) : (<>
              <div>Geidea order ID</div><div className="mono">{row.geidea_order_id || '—'}</div>
              <div>Session ID</div><div className="mono">{row.session_id || '—'}</div>
              {o?.paymentOperation && (<><div>PGW operation</div><div><span className="mono">{o.paymentOperation}</span>{o.paymentOperation !== row.operation ? <span className="muted"> (requested {row.operation})</span> : ''}</div></>)}
              {Array.isArray(o?.transactions) && o.transactions.length > 0 && (<><div>PGW transactions</div><div className="mono" style={{ fontSize: 12 }}>{[...o.transactions].reverse().map((t) => `${t.type} ${t.status}`).join(' · ')}</div></>)}
              {o && (<><div>Card on file</div><div>{o.cardOnFile ? 'Yes' : 'No'}{o.agreementId ? <> · agreement <span className="mono">{o.agreementId}</span> ({o.agreementType || '—'})</> : ' · no agreement on the PGW order'}{o.isPayWithToken ? ' · paid with a saved token' : ''}</div></>)}
              {o?.parentOrderId && (<><div>Parent order (PGW)</div><div className="mono">{o.parentOrderId}</div></>)}
            </>)}
            {row.options?.tokenCheckResult && (<><div>Token inquiry before payment</div><div>{row.options.tokenCheckResult.text}{row.options.tokenCheckResult.blocked ? ' Stopped here.' : row.options.tokenCheckResult.ok ? '' : ' Carried on anyway (check-only mode).'}</div></>)}
            <div>Authorized</div><div>{row.currency} {authorized.toFixed(2)}</div>
            <div>Captured</div><div>{row.currency} {captured.toFixed(2)}</div>
            <div>Refunded</div><div>{row.currency} {refunded.toFixed(2)}</div>
            {row.token_id && (<><div>Token</div><div className="mono">{row.token_id}</div></>)}
            {sc && (<><div>Saved card</div><div>{saved ? 'Saved by this order' : 'Paid with'}: {[sc.card?.brand, sc.card?.masked].filter(Boolean).join(' ') || sc.token_id || 'token pending'} · belongs to <b>{sc.created_by || '—'}</b>{saved && sc.status !== 'ACTIVE' ? ` (${sc.status})` : ''}</div></>)}
            {row.agreement_id && (<><div>Agreement</div><div className="mono">{row.agreement_id} ({row.agreement_type})</div></>)}
          </div>
        </div>
        <div className="card">
          <h2>Actions</h2>
          <OrderActions env={row.env} gateway={cybs ? 'CYBS' : mpgs ? 'MPGS' : 'Geidea'} refId={row.ref} currency={row.currency} detailed={row.detailed_status} authorized={authorized} captured={captured} refunded={refunded} amount={Number(row.amount)} />
        </div>
      </div>
      {!mpgs && !cybs && row.geidea_order_id && <MpgsCheck refId={row.ref} geideaOrderId={row.geidea_order_id} />}
      <div className="card">
        <h2>Key insights</h2>
        <Insights items={cybs ? cybsInsights(o) : mpgs ? mpgsInsights(o) : orderInsights(o)} empty={`Fetch the order from ${cybs ? 'CYBS' : mpgs ? 'MPGS' : 'Geidea'} to see insights.`} />
      </div>
      <div className="card">
        <h2>Request inspector</h2>
        <p className="sub" style={{ marginBottom: 10 }}>Every call this shop made to {cybs ? 'CYBS' : mpgs ? 'MPGS' : 'Geidea'} for this order, plus what came back through the browser, newest first. Credentials are masked.</p>
        <Inspector logs={logs} openFirst />
      </div>
    </div>
  );
}
