'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function PgOrderActions({ refId, amount, refunded, hasGid }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [by, setBy] = useState(hasGid ? 'gid' : 'uid');
  const [digest, setDigest] = useState('');
  const [partial, setPartial] = useState('');
  const [omitDescriptor, setOmitDescriptor] = useState(false);

  async function call(kind, body) {
    setBusy(kind); setMsg(null);
    const r = await fetch(`/api/payglocal/${encodeURIComponent(refId)}/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy('');
    if (!r.ok) setMsg({ tone: 'bad', text: j.error || `HTTP ${r.status}` });
    else {
      const res = j.response || {};
      const st = res.data?.status || res.status;
      setMsg({ tone: j.httpStatus >= 200 && j.httpStatus < 300 ? 'good' : 'bad', text: `HTTP ${j.httpStatus || 'no answer'} · ${st || j.error || 'no status'}${res.reasonCode ? ` · ${res.reasonCode}` : ''}${res.message ? ` · ${res.message}` : ''}` });
    }
    router.refresh();
  }

  return (
    <div className="card">
      <h2>Actions</h2>
      <h3 style={{ marginTop: 0 }}>Get Status</h3>
      <div className="row">
        <div className="seg">{[['gid', 'by GID'], ['uid', 'by merchantUniqueId']].map(([k, l]) => <button type="button" key={k} className={by === k ? 'on' : ''} disabled={k === 'gid' && !hasGid} onClick={() => setBy(k)}>{l}</button>)}</div>
        <select value={digest} onChange={(e) => setDigest(e.target.value)} style={{ width: 'auto' }} title="What the JWS digests on this GET (undocumented by PayGlocal)">
          <option value="">Sign as set in Admin</option><option value="path">Sign the path</option><option value="url">Sign the full URL</option><option value="empty">Sign an empty string</option>
        </select>
        <button disabled={!!busy} onClick={() => call('status', { by, statusDigest: digest || undefined })}>{busy === 'status' ? 'Asking…' : 'Get Status'}</button>
      </div>
      <p className="hint">If PayGlocal answers 401, try another signing option: the one that works is the answer for PGW.</p>
      <h3>Refund</h3>
      <div className="row">
        <button className="ghost" disabled={!!busy || !hasGid || refunded >= amount} onClick={() => call('refund', { type: 'F', omitDescriptor })}>{busy === 'refund' ? 'Sending…' : `Full refund (${amount.toFixed(2)})`}</button>
        <input style={{ width: 110 }} placeholder="Amount" inputMode="decimal" value={partial} onChange={(e) => setPartial(e.target.value)} />
        <button className="ghost" disabled={!!busy || !hasGid || !(Number(partial) > 0)} onClick={() => call('refund', { type: 'P', amount: partial, omitDescriptor })}>Partial refund</button>
      </div>
      <div className="omit" style={{ marginTop: 8 }}><label><input type="checkbox" checked={omitDescriptor} onChange={(e) => setOmitDescriptor(e.target.checked)} />Leave out merchantDescriptor</label></div>
      <p className="hint">SENT_FOR_REFUND means the bank accepted the refund, not that it is paid (PayGlocal, 14-Dec).</p>
      {msg && <div className={`msg ${msg.tone}`}>{msg.text}</div>}
    </div>
  );
}
