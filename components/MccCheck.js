'use client';
// R33: "Check MCC" button and popup. Opens by itself once after sign-in (login page sets mcc_prompt).
import { useEffect, useRef, useState } from 'react';
import { fmtDT } from '@/lib/time';

const ENV = [['test', 'Test'], ['staging', 'Staging'], ['production', 'Production']];
const read = (store, k) => { try { return JSON.parse(window[store].getItem(k)); } catch { return null; } };
const write = (store, k, v) => { try { v === null ? window[store].removeItem(k) : window[store].setItem(k, JSON.stringify(v)); } catch {} };
const RESULTS = 'mcc_results', CARD = 'mcc_card';

export default function MccCheck({ pub, role, tokens, env: pageEnv, route, prompt = false }) {
  const dlg = useRef(null);
  const [env, setEnv] = useState(pageEnv);
  const [gateway, setGateway] = useState(route === 'cybs' ? 'cybs' : 'mpgs');
  const [cardId, setCardId] = useState('');
  const [results, setResults] = useState({});
  const [last, setLast] = useState({}); // card used last, per environment
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    setResults(read('sessionStorage', RESULTS) || {});
    setLast(read('localStorage', CARD) || {});
    if (prompt && read('sessionStorage', 'mcc_prompt')) { write('sessionStorage', 'mcc_prompt', null); dlg.current?.showModal(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setEnv(pageEnv); setGateway(route === 'cybs' ? 'cybs' : 'mpgs'); setErr(''); }, [pageEnv, route]);

  const mid = pub.envs?.[env]?.mpgs?.merchantId || '';
  const ready = !!pub.envs?.[env]?.mpgs?.ready;
  const locked = role !== 'admin' && !pub.allowDemoOnProduction;
  // One entry per card. Cards saved on MPGS direct first: their token is certain to be an MPGS token.
  const seen = new Set();
  const cards = tokens
    .filter((t) => t.status === 'ACTIVE' && t.token_id && t.env === env && (t.route || 'geidea') !== 'cybs')
    .sort((a, b) => (b.route === 'mpgs') - (a.route === 'mpgs'))
    .filter((t) => { const k = (t.card?.masked || t.token_id).replace(/[*x]+/i, '-'); return seen.has(k) ? false : seen.add(k); });
  const picked = cardId === 'test' || cards.some((t) => String(t.id) === String(cardId)) ? String(cardId)
    : cards.some((t) => t.id === last[env]) ? String(last[env]) : cards[0] ? String(cards[0].id) : 'test';
  const key = `${env}|${mid}`;
  const res = gateway === 'mpgs' ? results[key] : null;
  // The strip next to the button always speaks about what the page is set to
  const pageRes = route === 'cybs' ? null : results[`${pageEnv}|${pub.envs?.[pageEnv]?.mpgs?.merchantId || ''}`];

  async function check() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/mcc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ env, gateway, cardId: picked }) });
      const j = await r.json().catch(() => ({}));
      const next = { ...results };
      if (r.ok) { next[`${j.env}|${j.merchantId}`] = j; if (picked !== 'test') { const l = { ...last, [env]: Number(picked) }; setLast(l); write('localStorage', CARD, l); } }
      else { delete next[key]; setErr(j.error || `The check failed (HTTP ${r.status}).`); }
      setResults(next); write('sessionStorage', RESULTS, next);
    } catch (e) { setErr(`The check failed: ${e.message}`); }
    setBusy(false);
  }

  return (
    <div className="mcc">
      <button type="button" className="rainbow" onClick={() => { setErr(''); dlg.current.showModal(); }}>Check MCC before you proceed</button>
      <span className={`mcc-last ${pageRes ? (pageRes.cashLike ? 'bad' : 'good') : ''}`} role="status">
        {pageRes ? <><b>MCC {pageRes.mcc}</b>{pageRes.cashLike ? `, ${pageRes.name}. Do not use a personal credit card.` : ', not on the cash-like list.'} <span className="muted">MID {pageRes.merchantId}, {fmtDT(pageRes.at)}</span></>
          : route === 'cybs' ? 'CYBS does not return the MCC, so it can\'t be checked for this route.' : 'Not checked in this session.'}
      </span>

      <dialog ref={dlg} className="mcc-dlg" aria-labelledby="mcc-h" onClick={(e) => { if (e.target === dlg.current) dlg.current.close(); }}>
        <div className="mcc-in">
          <h2 id="mcc-h">Check the MCC before you pay</h2>
          <p>Some merchant category codes make a bank treat a payment or refund as a cash advance, and charge a fee for it. This check takes no payment.</p>
          <div className="opt-row">
            <div className="fld"><span className="f">Environment</span><div className="seg">{ENV.map(([k, l]) => <button type="button" key={k} className={env === k ? 'on' : ''} aria-pressed={env === k} disabled={busy || (k === 'production' && locked)} onClick={() => { setEnv(k); setErr(''); }}>{l}</button>)}</div></div>
            <div className="fld"><span className="f">Gateway</span><div className="seg">{[['mpgs', 'MPGS and Geidea PGW'], ['cybs', 'CYBS']].map(([k, l]) => <button type="button" key={k} className={gateway === k ? 'on' : ''} aria-pressed={gateway === k} disabled={busy} onClick={() => { setGateway(k); setErr(''); }}>{l}</button>)}</div></div>
          </div>
          {gateway === 'cybs' ? <div className="msg warn">CYBS does not return the MCC. Ask the CYBS contact which MCC is set on MID {pub.envs?.[env]?.cybs?.merchantId || '(not set)'} before you use a personal credit card.</div>
            : !ready ? <div className="msg warn">MPGS is not set up for this environment, so there is nothing to check. An admin can add it in Admin.</div>
            : (<>
              <label className="f" htmlFor="mcc-card">Card used to ask MPGS (not charged)</label>
              <select id="mcc-card" value={picked} disabled={busy} onChange={(e) => { setCardId(e.target.value); setErr(''); }}>
                {cards.map((t) => <option key={t.id} value={t.id}>{[t.card?.brand, t.card?.masked?.replace(/[*x]+/i, ' •••• ') || t.token_id.slice(0, 12), t.card?.issuer].filter(Boolean).join(', ')}</option>)}
                <option value="test">Mastercard test number (not a real card)</option>
              </select>
              <p className="hint">Reads MID {mid}. For Geidea PGW, this is right only if PGW sends the merchant to this MID.</p>
            </>)}
          {err && <div className="msg bad" role="alert">{err}</div>}
          {res && !err && (
            <div className={`mcc-res ${res.cashLike ? 'bad' : 'good'}`} role="status">
              <span className="mcc-code">{res.mcc}</span>
              <div><b>{res.cashLike ? `${res.name}: a bank may charge a cash advance fee` : 'Not on the cash-like list'}</b>
                <p>{res.cashLike ? 'Do not pay or refund with a personal credit card on this MID until the MCC is corrected.' : 'A cash advance fee is unlikely with this code. Each bank decides for itself.'}</p>
                <p className="muted">MID {res.merchantId}, checked {fmtDT(res.at)}</p></div>
            </div>
          )}
          <div className="row mcc-act">
            {gateway === 'mpgs' && ready && <button type="button" className="rainbow" disabled={busy} onClick={check}>{busy ? 'Asking MPGS…' : res ? 'Check again' : 'Check MCC'}</button>}
            <button type="button" className="ghost" onClick={() => dlg.current.close()}>{res ? 'Close' : 'Skip for now'}</button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
