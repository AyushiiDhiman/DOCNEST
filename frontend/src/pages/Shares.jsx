import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Chip, Empty, ErrorNote, Skeleton, fmtDate, useFeedback } from '../ui.jsx';

const EXPIRY = [[24, '1 day'], [72, '3 days'], [168, '7 days'], [720, '30 days']];

export default function Shares() {
  const { toast, confirm } = useFeedback();
  const [shares, setShares] = useState(null);
  const [docs, setDocs] = useState([]);
  const [sel, setSel] = useState(new Set());
  const [purpose, setPurpose] = useState('');
  const [permission, setPermission] = useState('view');
  const [hours, setHours] = useState(72);
  const [created, setCreated] = useState(null);
  const [log, setLog] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    Promise.all([api.get('/shares'), api.get('/documents')]).then(([s, d]) => { setShares(s.shares); setDocs(d.documents); }).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function create(e) {
    e.preventDefault(); setError('');
    try {
      const r = await api.post('/shares', { docIds: [...sel], purpose, permission, expiresInHours: Number(hours) });
      setCreated(r); setSel(new Set()); setPurpose(''); load(); toast('Link created. Copy it now: it is shown only once.', 'info');
    } catch (err) { setError(err.message); }
  }

  return (
    <>
      <header className="page-head"><h1>Shared links</h1></header>
      <ErrorNote error={error} />
      <form className="panel" onSubmit={create}>
        <h2>Share documents</h2>
        {docs.length === 0 ? <p className="muted">Upload a document first.</p> : (
          <fieldset>
            <legend>Choose documents</legend>
            {docs.map((d) => <label key={d._id} className="check"><input type="checkbox" checked={sel.has(d._id)} onChange={() => toggle(d._id)} />{d.name}</label>)}
          </fieldset>
        )}
        <label>What is this for?<input required minLength={3} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Internship application at Acme" /></label>
        <div className="pair">
          <label>Recipient can
            <select value={permission} onChange={(e) => setPermission(e.target.value)}>
              <option value="view">View only</option>
              <option value="download">View and download</option>
            </select>
          </label>
          <label>Link expires after
            <select value={hours} onChange={(e) => setHours(e.target.value)}>{EXPIRY.map(([h, t]) => <option key={h} value={h}>{t}</option>)}</select>
          </label>
        </div>
        <button className="primary" disabled={sel.size === 0}>Create link</button>
        <p className="fineprint">View-only stops easy downloading but cannot stop someone from taking a screenshot. Share only with people you trust.</p>
      </form>

      {created && (
        <div className="callout" role="status">
          <p><strong>Link created.</strong> Copy it now. For your security it is shown only once.</p>
          <input readOnly value={created.url} onFocus={(e) => e.target.select()} aria-label="Share link" />
          <button onClick={async () => { try { await navigator.clipboard.writeText(created.url); toast('Link copied.'); } catch { toast('Select the link and copy it by hand.', 'warn'); } }}>Copy link</button>
        </div>
      )}

      {!shares && !error && <Skeleton rows={3} />}
      {shares && shares.length === 0 && <Empty title="No links yet">Links you create appear here, with their access history.</Empty>}
      {shares && shares.length > 0 && (
        <div className="scroll"><table className="table">
          <thead><tr><th>Purpose</th><th>Documents</th><th>Expires</th><th>Opened</th><th>Status</th><th /></tr></thead>
          <tbody>
            {shares.map((s) => (
              <tr key={s._id}>
                <td>{s.purpose}</td>
                <td>{s.docs.map((d) => d.name).join(', ')}</td>
                <td className="num">{fmtDate(s.expiresAt)}</td>
                <td className="num">{s.accessCount}</td>
                <td><Chip tone={s.status === 'active' ? 'good' : 'neutral'}>{s.status}</Chip></td>
                <td className="row-actions">
                  <button className="link" onClick={async () => setLog({ id: s._id, entries: (await api.get(`/shares/${s._id}/log`)).log })}>History</button>
                  {s.status === 'active' && <button className="link danger-text" onClick={async () => { if (await confirm({ title: 'Revoke this link?', body: `Anyone using the link for “${s.purpose}” will lose access straight away.`, confirmLabel: 'Revoke link', danger: true })) { await api.del(`/shares/${s._id}`); toast('Link revoked.'); load(); } }}>Revoke</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {log && (
        <section className="panel">
          <h2>Access history</h2>
          {log.entries.length === 0 ? <p className="muted">Nobody has opened this link yet.</p> : (
            <ul className="rows">{log.entries.slice(0, 50).map((l, i) => <li key={i}><span>{l.action}</span><span className="muted">{new Date(l.at).toLocaleString('en-IN')}</span><span className="muted">{l.ip}</span></li>)}</ul>
          )}
        </section>
      )}
    </>
  );
}
