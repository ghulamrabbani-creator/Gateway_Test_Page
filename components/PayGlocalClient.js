'use client';
// R34: PayGlocal PayCollect builder. The form fills the request; "Leave out" switches drop parts of it,
// so the sandbox checks (which fields are mandatory) can be run by clicking. Extra JSON is merged last.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { fmtDT } from '@/lib/time';
import CopyButton from './CopyButton';

const today = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
const DEF = {
  amount: '10.00', currency: 'AED', merchantRef: '', notes: 'Bench test',
  firstName: 'Ghulam', lastName: 'Rabbani', email: 'test@example.com', callingCode: '+971', phone: '562186147',
  street: 'Al Barsha 1', city: 'Dubai', state: 'Dubai', postal: '00000', country: 'AE',
  invoiceNumber: '', invoiceDate: today(), buyerNonInd: 'N', advance: 'N',
  shipCountry: 'AE',
};
const OMIT = [['billing', 'billingData'], ['shipping', 'shippingData'], ['invoice', 'invoiceData'], ['buyer', 'buyer name + address'], ['descriptor', 'merchantDescriptor']];
const tone = (s) => (s === 'Success' ? 'good' : s === 'Failed' ? 'bad' : 'warn');

export default function PayGlocalClient({ mids, parentMid, ready, isAdmin, setup, callbackUrl, webhookUrl, orders }) {
  const [f, setF] = useState(DEF);
  const [mid, setMid] = useState(mids[0] || '');
  const [omit, setOmit] = useState({});
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const extraObj = useMemo(() => { if (!extra.trim()) return {}; try { return JSON.parse(extra); } catch { return null; } }, [extra]);
  const payload = useMemo(() => {
    const p = { merchantTxnId: '(merchant reference)', merchantUniqueId: '(merchant reference)', paymentData: { totalAmount: f.amount, txnCurrency: f.currency } };
    if (!omit.descriptor) p.merchantDescriptor = { notes: f.notes };
    const addr = { addressStreet1: f.street, addressCity: f.city, addressState: f.state, addressPostalCode: f.postal, addressCountry: f.country };
    if (!omit.billing) p.paymentData.billingData = { firstName: f.firstName, lastName: f.lastName, ...addr, emailId: f.email, callingCode: f.callingCode, phoneNumber: f.phone };
    if (!omit.shipping) p.shippingData = { firstName: f.firstName, lastName: f.lastName, ...addr, addressCountry: f.shipCountry, emailId: f.email, callingCode: f.callingCode, phoneNumber: f.phone };
    if (!omit.invoice) {
      p.invoiceData = { isPaymentTermsAdvance: f.advance, isBuyerNonIndividual: f.buyerNonInd, invoiceNumber: f.invoiceNumber || '(INV-merchant reference)', invoiceDate: f.invoiceDate };
      if (!omit.buyer) Object.assign(p.invoiceData, { buyerName: `${f.firstName} ${f.lastName}`.trim(), buyerAddress: [f.street, f.city, f.country].filter(Boolean).join(', ') });
    }
    p.merchantCallbackURL = callbackUrl;
    return extraObj ? deepMerge(p, extraObj) : p;
  }, [f, omit, extraObj, callbackUrl]);

  async function send() {
    setBusy(true); setRes(null);
    const ref = f.merchantRef.trim() || `PG-${Math.random().toString(16).slice(2, 10).toUpperCase()}-${Math.floor(Date.now() / 1000)}`;
    const body = JSON.parse(JSON.stringify(payload));
    delete body.merchantTxnId; delete body.merchantUniqueId; delete body.merchantCallbackURL;
    if (body.invoiceData && body.invoiceData.invoiceNumber === '(INV-merchant reference)') body.invoiceData.invoiceNumber = `INV-${ref}`;
    const r = await fetch('/api/payglocal/initiate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mid, merchantRef: ref, payload: body }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    setRes(r.ok ? j : { error: j.error || `HTTP ${r.status}` });
  }

  return (
    <div>
      <h1>PayGlocal: new payment</h1>
      <p className="sub">PayCollect on the PayGlocal UAT sandbox: the customer picks UPI, net banking or a card on PayGlocal's page. The request is signed (JWS) and encrypted (JWE) on the server with the keys in Admin → PayGlocal.</p>
      {!ready && <div className="msg warn">PayGlocal is not set up yet. {isAdmin ? <>Add the private key, PayGlocal's certificate and both key IDs in <Link href="/admin?tab=payglocal">Admin → PayGlocal</Link>.</> : 'Ask an admin to add the keys in Admin → PayGlocal.'}</div>}
      <div className="grid g2">
        <div>
          <div className="card">
            <h2>Payment</h2>
            <label className="f">Transacting MID</label>
            <div className="seg">{mids.map((m) => <button type="button" key={m} className={m === mid ? 'on' : ''} onClick={() => setMid(m)}>{m}{m === parentMid ? ' (parent)' : ''}</button>)}</div>
            <p className="hint">{mid === parentMid ? 'Parent MID: no portfolio parameter is sent.' : `Child MID: signed with the parent's key; ${setup.kidMidPlace === 'off' ? 'no parent parameter sent' : `${setup.kidMidName}: ${parentMid} sent in ${setup.kidMidPlace === 'both' ? 'the HTTP and JWS headers' : setup.kidMidPlace === 'http' ? 'the HTTP header' : 'the JWS header'}`}.`}</p>
            <div className="grid g2">
              <div><label className="f">Amount</label><input value={f.amount} onChange={set('amount')} inputMode="decimal" /></div>
              <div><label className="f">Currency</label><select value={f.currency} onChange={set('currency')}>{['AED', 'USD', 'INR', 'EUR', 'GBP'].map((c) => <option key={c}>{c}</option>)}</select></div>
            </div>
            <label className="f">Merchant reference (merchantTxnId and merchantUniqueId; blank = generated)</label>
            <input className="mono" placeholder="PG-XXXXXXXX-…" value={f.merchantRef} onChange={set('merchantRef')} />
            <label className="f">merchantDescriptor.notes</label>
            <input value={f.notes} onChange={set('notes')} />
          </div>
          <div className="card">
            <h2>Customer</h2>
            <div className="grid g2">
              <div><label className="f">First name</label><input value={f.firstName} onChange={set('firstName')} /></div>
              <div><label className="f">Last name</label><input value={f.lastName} onChange={set('lastName')} /></div>
              <div><label className="f">Email</label><input value={f.email} onChange={set('email')} /></div>
              <div className="grid g2" style={{ gap: 8 }}><div><label className="f">Calling code</label><input value={f.callingCode} onChange={set('callingCode')} /></div><div><label className="f">Phone</label><input value={f.phone} onChange={set('phone')} /></div></div>
              <div><label className="f">Street</label><input value={f.street} onChange={set('street')} /></div>
              <div><label className="f">City</label><input value={f.city} onChange={set('city')} /></div>
              <div><label className="f">State</label><input value={f.state} onChange={set('state')} /></div>
              <div><label className="f">Postal code</label><input value={f.postal} onChange={set('postal')} /></div>
              <div><label className="f">Billing country</label><input className="mono" value={f.country} onChange={set('country')} /></div>
              <div><label className="f">Shipping country (required for APMs)</label><input className="mono" value={f.shipCountry} onChange={set('shipCountry')} /></div>
            </div>
            <p className="hint">Country format (ISO2 or ISO3) is one of the sandbox checks: try both.</p>
          </div>
          <div className="card">
            <h2>Invoice data</h2>
            <div className="grid g2">
              <div><label className="f">invoiceNumber (blank = INV-reference)</label><input className="mono" value={f.invoiceNumber} onChange={set('invoiceNumber')} /></div>
              <div><label className="f">invoiceDate (yyyyMMdd)</label><input className="mono" value={f.invoiceDate} onChange={set('invoiceDate')} /></div>
              <div><label className="f">isBuyerNonIndividual</label><select value={f.buyerNonInd} onChange={set('buyerNonInd')}><option>N</option><option>Y</option></select></div>
              <div><label className="f">isPaymentTermsAdvance</label><select value={f.advance} onChange={set('advance')}><option>N</option><option>Y</option></select></div>
            </div>
            <p className="hint">Geidea will always send isPaymentTermsAdvance N. Buyer name and address come from Customer.</p>
          </div>
          <div className="card">
            <h2>Sandbox checks</h2>
            <label className="f">Leave out of the request</label>
            <div className="omit">{OMIT.map(([k, l]) => <label key={k}><input type="checkbox" checked={!!omit[k]} onChange={(e) => setOmit({ ...omit, [k]: e.target.checked })} />{l}</label>)}</div>
            <label className="f">Extra JSON, merged into the request (e.g. {'{"riskData": {...}}'})</label>
            <textarea rows={4} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder='{"riskData": {"customerData": {"ipAddress": "1.2.3.4"}}}' />
            {extraObj === null && <div className="msg bad">Extra JSON is not valid.</div>}
          </div>
        </div>
        <div>
          <div className="card" style={{ position: 'sticky', top: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><h2>Request (before encryption)</h2><CopyButton text={JSON.stringify(payload, null, 2)} /></div>
            <div className="mono muted" style={{ fontSize: 12 }}>POST {setup.host}{setup.apiPrefix}/payments/initiate/paycollect</div>
            <pre className="json" style={{ maxHeight: 420, overflow: 'auto' }}>{JSON.stringify(payload, null, 2)}</pre>
            <button disabled={!ready || busy || extraObj === null || !mid} onClick={send}>{busy ? 'Sending…' : 'Send to PayGlocal'}</button>
            {res?.error && <div className="msg bad">{res.error}</div>}
            {res && !res.error && (
              <div style={{ marginTop: 12 }}>
                <div className={`msg ${res.ok ? 'good' : 'bad'}`}>
                  HTTP {res.httpStatus || 'no answer'} · {res.response?.status || res.error || 'no status'}{res.response?.reasonCode ? ` · ${res.response.reasonCode}` : ''}{res.response?.message ? ` · ${res.response.message}` : ''}
                </div>
                <div className="row">
                  {res.redirectUrl && <a className="btn" href={res.redirectUrl}>Open PayGlocal's page</a>}
                  <Link className="btn ghost" href={`/payglocal/orders/${encodeURIComponent(res.ref)}`}>Order {res.ref} and API calls</Link>
                </div>
                <pre className="json" style={{ maxHeight: 260, overflow: 'auto' }}>{JSON.stringify(res.response, null, 2)}</pre>
              </div>
            )}
            <h3>URLs for PayGlocal</h3>
            <div className="kv mono" style={{ fontSize: 12 }}><div>Callback</div><div>{callbackUrl}</div><div>Webhook</div><div>{webhookUrl}</div></div>
            <p className="hint">The callback URL is sent in each request. The webhook URL is set per transacting MID by PayGlocal support.</p>
          </div>
        </div>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead><tr><th>Merchant reference</th><th>MID</th><th>Amount</th><th>Status</th><th>Created</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.ref}>
                <td className="mono"><Link href={`/payglocal/orders/${encodeURIComponent(o.ref)}`}>{o.ref}</Link>{o.gid && <div className="muted" style={{ fontSize: 11 }}>{o.gid}</div>}</td>
                <td className="mono">{o.mid}</td>
                <td>{o.currency} {Number(o.amount).toFixed(2)}{Number(o.refunded) > 0 && <div className="muted" style={{ fontSize: 11 }}>refunded {Number(o.refunded).toFixed(2)}</div>}</td>
                <td><span className={`pill ${tone(o.status)}`}>{o.pgStatus || o.status}</span></td>
                <td className="muted">{fmtDT(o.at)} · {o.by}</td>
              </tr>
            ))}
            {!orders.length && <tr><td colSpan={5} className="muted">No PayGlocal orders yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function deepMerge(a, b) {
  if (Array.isArray(b) || typeof b !== 'object' || b === null) return b;
  const out = { ...(a || {}) };
  for (const k of Object.keys(b)) out[k] = typeof b[k] === 'object' && b[k] && !Array.isArray(b[k]) ? deepMerge(a?.[k], b[k]) : b[k];
  return out;
}
