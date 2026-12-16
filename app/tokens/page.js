'use client';
// R32: token inquiry. Any value, sent as typed, to MPGS or CYBS; results stack up so answers can be compared.
import { useState } from 'react';
import { useSettings } from '@/lib/clientState';
import Insights from '@/components/Insights';
import CopyButton from '@/components/CopyButton';
import { fmtT } from '@/lib/time';

const Seg = ({ value, onChange, options }) => <div className="seg">{options.map(([v, l]) => <button type="button" key={String(v)} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}</div>;
const ENV = [['test', 'Test'], ['staging', 'Staging'], ['production', 'Production']];
const GW = { mpgs: 'MPGS', cybs: 'CYBS' };

export default function TokenInquiry() {
  const [s] = useSettings();
  const [envPick, setEnv] = useState(null);
  const [gwPick, setGw] = useState(null);
  const [value, setValue] = useState('');
  const [convert, setConvert] = useState(false);
  const [ver, setVer] = useState('both');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);
  const env = envPick || s.env;
  const gw = gwPick || (s.route === 'cybs' ? 'cybs' : 'mpgs');

  async function go(ev) {
    ev.preventDefault();
    setBusy(true); setErr('');
    const versions = gw === 'cybs' ? [''] : ver === 'both' ? ['', '100'] : ver === '100' ? ['100'] : [''];
    for (const version of versions) {
      try {
        const r = await fetch('/api/tokens/inquiry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ env, gateway: gw, value, convert: gw === 'mpgs' && convert, version }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { setErr(j.error || `HTTP ${r.status}`); break; }
        const item = { ...j, id: `${Date.now()}-${version}`, at: new Date().toISOString(), env, gw };
        setList((l) => [item, ...l].slice(0, 30));
        setOpen(item.id);
      } catch (e) { setErr(e.message); break; }
    }
    setBusy(false);
  }
  const cur = list.find((x) => x.id === open);
  const raw = cur ? JSON.stringify(cur.body ?? cur.error, null, 2) : '';
  return (
    <div>
      <h1>Token inquiry</h1>
      <p className="sub">Ask MPGS or CYBS about any token value, including wrong, deleted or blocked ones, and see the response as it comes back. Nothing is charged or changed.</p>
      <form className="card" onSubmit={go} style={{ maxWidth: 760 }}>
        <div className="opt-row">
          <div className="fld"><label className="f">Gateway</label><Seg value={gw} onChange={setGw} options={[['mpgs', 'MPGS token'], ['cybs', 'CYBS instrument identifier']]} /></div>
          <div className="fld"><label className="f">Environment</label><Seg value={env} onChange={setEnv} options={ENV} /></div>
        </div>
        <label className="f" htmlFor="tokval">Token value</label>
        <input id="tokval" className="mono" autoComplete="off" spellCheck={false} placeholder={gw === 'mpgs' ? '0A151FC68CE04A767F8408DF365BE30A' : '7042250006244998240'} value={value} onChange={(e) => setValue(e.target.value)} />
        {gw === 'mpgs' && (
          <div className="opt-row">
            <div className="fld"><label className="f">Send it</label><Seg value={convert} onChange={setConvert} options={[[false, 'As typed'], [true, 'Converted from a Geidea token ID']]} /><p className="hint">PGW uses the Geidea token ID without dashes, in upper case, as the MPGS token.</p></div>
            <div className="fld"><label className="f">MPGS API version</label><Seg value={ver} onChange={setVer} options={[['', 'As set in Admin'], ['100', 'v100'], ['both', 'Both']]} /><p className="hint">UAE PGW runs on v80, which has shown only whether a network token exists. v100 also documents its status, e.g. SUSPENDED.</p></div>
          </div>
        )}
        <p className="hint">{gw === 'mpgs' ? 'GET /token/{value}. MPGS only searches the repository linked to the MID, so "not found" can also mean another repository.' : 'GET /tms/v1/instrumentidentifiers/{value}. state is the instrument identifier; tokenizedCard.state is the network token.'}</p>
        <button disabled={busy || !value.trim()}>{busy ? 'Asking…' : 'Send inquiry'}</button>
        {err && <div className="msg bad" role="alert" style={{ marginTop: 12 }}>{err}</div>}
      </form>
      {list.length > 0 && (
        <div className="card" style={{ overflowX: 'auto' }}>
          <h2>This session</h2>
          <table>
            <thead><tr><th>Time (UAE)</th><th>Sent to</th><th>Token</th><th>HTTP</th><th>Token state</th><th>Network token</th><th>Gateway-token rule</th><th></th></tr></thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.id}>
                  <td className="muted">{fmtT(x.at)}</td>
                  <td>{GW[x.gw]}{x.version ? ` v${x.version}` : ''}, {x.env}</td>
                  <td className="mono">{x.queried.length > 34 ? `${x.queried.slice(0, 34)}…` : x.queried}</td>
                  <td><span className={`pill ${x.ok ? 'good' : 'bad'}`}>{x.status || 'ERR'}</span></td>
                  <td className="mono">{x.state.gw || (x.state.answered ? 'Not found' : 'Unknown')}</td>
                  <td className="mono">{x.state.nt || (x.state.ntProvider ? `${x.state.ntProvider}, no status` : '—')}</td>
                  <td><span className={`pill ${x.verdict.ok ? 'good' : 'bad'}`}>{x.verdict.ok ? 'Go on' : 'Stop'}</span></td>
                  <td><button type="button" className="ghost small" onClick={() => setOpen(x.id)} disabled={open === x.id}>Show</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cur && (
        <div className="card">
          <h2>{GW[cur.gw]}{cur.version ? ` v${cur.version}` : ''} answer</h2>
          <div className={`msg ${cur.verdict.ok && cur.verdictNt.ok ? 'good' : cur.verdict.ok ? 'warn' : 'bad'}`}>{cur.verdictNt.text}</div>
          <Insights items={cur.insights} />
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}><h3 style={{ margin: 0 }}>Response (HTTP {cur.status || 'none'}) <span className="muted mono" style={{ fontSize: 12 }}>{cur.queried}</span></h3><CopyButton text={raw} /></div>
          <pre className="json">{raw}</pre>
        </div>
      )}
    </div>
  );
}
