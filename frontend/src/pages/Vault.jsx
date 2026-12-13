import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Chip, Empty, ErrorNote, Icon, Skeleton, docStatus, expiryNote, fmtDate, fmtSize, usePoll } from '../ui.jsx';

const STATUS_FILTERS = [['', 'Any status'], ['review', 'Needs your check'], ['expiring', 'Expiring or expired'], ['confirmed', 'Confirmed']];

export default function Vault() {
  const navigate = useNavigate();
  const [docs, setDocs] = useState(null);
  const [types, setTypes] = useState({});
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [queue, setQueue] = useState([]);
  const [drag, setDrag] = useState(false);
  const input = useRef(null);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (type) p.set('docType', type);
    api.get(`/documents?${p}`).then((r) => { setDocs(r.documents); setTypes(r.docTypes); setError(''); }).catch((e) => setError(e.message));
  }, [q, type]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  usePoll(load, !!docs?.some((d) => d.ocrStatus === 'pending'));

  async function addFiles(files) {
    const items = files.map((f, i) => ({ id: `${Date.now()}-${i}`, name: f.name, state: 'waiting', msg: '' }));
    setQueue(items);
    const mark = (id, patch) => setQueue((qu) => qu.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    for (const [i, f] of files.entries()) {
      mark(items[i].id, { state: 'uploading' });
      try { await api.upload('/documents', f); mark(items[i].id, { state: 'done' }); } catch (e) { mark(items[i].id, { state: 'error', msg: e.message }); }
      load();
    }
  }

  const shown = useMemo(() => (docs || []).filter((d) => {
    const s = docStatus(d);
    if (status === 'review') return !d.confirmed && d.ocrStatus !== 'pending';
    if (status === 'expiring') return !!expiryNote(d);
    if (status === 'confirmed') return s.tone === 'good';
    return true;
  }), [docs, status]);

  const busy = queue.some((x) => x.state === 'waiting' || x.state === 'uploading');
  const filtered = q || type || status;

  return (
    <>
      <header className="page-head"><h1>Documents</h1></header>
      <div className={`drop ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) addFiles([...e.dataTransfer.files]); }}>
        <p>Drop PDF, JPG or PNG files here (up to 10 MB each)</p>
        <button className="primary" onClick={() => input.current.click()} disabled={busy}><Icon name="upload" size={16} /> {busy ? 'Uploading…' : 'Choose files'}</button>
        <input ref={input} type="file" hidden multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
        {queue.length > 0 && (
          <ul className="queue" aria-label="Upload progress">
            {queue.map((x) => (
              <li key={x.id}>
                <span className="name">{x.name}</span>
                {x.state === 'done' && <Chip tone="good">Uploaded</Chip>}
                {x.state === 'uploading' && <Chip tone="info">Uploading…</Chip>}
                {x.state === 'waiting' && <Chip>Waiting</Chip>}
                {x.state === 'error' && <><Chip tone="bad">Not uploaded</Chip><span className="muted">{x.msg}</span></>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="toolbar">
        <input type="search" placeholder="Search names and text inside documents" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search documents" />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by type">
          <option value="">All types</option>
          {Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          {STATUS_FILTERS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {!docs && !error && <Skeleton rows={5} />}
      {docs && <p className="count muted">{shown.length} document{shown.length === 1 ? '' : 's'}{filtered ? ' match' : ''}</p>}
      {docs && shown.length === 0 && <Empty title={filtered ? 'No matches' : 'No documents yet'}>{filtered ? 'Try a different search or filter.' : 'Add your first marksheet or certificate above.'}</Empty>}
      {shown.length > 0 && (
        <div className="scroll">
          <table className="table">
            <thead><tr><th>Name</th><th>Type</th><th>Expires</th><th>Size</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((d) => {
                const s = docStatus(d);
                const ex = expiryNote(d);
                return (
                  <tr key={d._id} className="click" onClick={() => navigate(`/vault/${d._id}`)}>
                    <td><Link to={`/vault/${d._id}`} onClick={(e) => e.stopPropagation()}>{d.name}</Link></td>
                    <td>{types[d.docType] || d.docType}</td>
                    <td className="num">{d.fields?.expiryDate ? <span className="expiry">{fmtDate(d.fields.expiryDate)}{ex && <Chip tone={ex.tone}>{ex.text}</Chip>}</span> : <span className="muted">None</span>}</td>
                    <td className="num">{fmtSize(d.size)}</td>
                    <td><Chip tone={s.tone}>{s.text}</Chip></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
