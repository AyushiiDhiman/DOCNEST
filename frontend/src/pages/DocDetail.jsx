import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fetchBlob, saveFile } from '../api.js';
import { Chip, ErrorNote, Skeleton, docStatus, fmtDate, fmtSize, toInput, useFeedback, usePoll } from '../ui.jsx';

export default function DocDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast, confirm } = useFeedback();
  const [doc, setDoc] = useState(null);
  const [types, setTypes] = useState({});
  const [form, setForm] = useState(null);
  const [preview, setPreview] = useState(null);
  const [verify, setVerify] = useState(null);
  const [error, setError] = useState('');
  const replace = useRef(null);
  const lastSha = useRef('');

  const load = useCallback(async () => {
    try {
      const { document } = await api.get(`/documents/${id}`);
      setDoc(document);
      // Refill the form only when the reading finishes or the file changes, so edits are not overwritten.
      if (lastSha.current !== `${document.sha256}:${document.ocrStatus}`) {
        lastSha.current = `${document.sha256}:${document.ocrStatus}`;
        setForm({ name: document.name, category: document.category, docType: document.docType, issueDate: toInput(document.fields?.issueDate), expiryDate: toInput(document.fields?.expiryDate) });
      }
    } catch (e) { setError(e.message); }
  }, [id]);

  useEffect(() => { load(); api.get('/documents/types').then((r) => setTypes(r.docTypes)).catch(() => {}); }, [load]);
  usePoll(load, doc?.ocrStatus === 'pending');

  useEffect(() => {
    if (!doc) return undefined;
    let url; let dead = false;
    fetchBlob(`/documents/${id}/file`).then(({ blob }) => { if (!dead) { url = URL.createObjectURL(blob); setPreview({ url, mime: blob.type }); } }).catch((e) => setError(e.message));
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [id, doc?.sha256]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(confirm) {
    setError('');
    try {
      const { document } = await api.patch(`/documents/${id}`, {
        name: form.name, category: form.category, docType: form.docType,
        fields: { issueDate: form.issueDate || null, expiryDate: form.expiryDate || null },
        ...(confirm ? { confirmed: true } : {}),
      });
      setDoc(document); toast(confirm ? 'Details confirmed.' : 'Changes saved.');
    } catch (e) { setError(e.message); }
  }

  async function replaceFile(file) {
    setError('');
    try { await api.upload(`/documents/${id}/replace`, file); lastSha.current = ''; await load(); toast('New version uploaded. Check the details DocNest reads from it.', 'info'); } catch (e) { setError(e.message); }
  }

  async function remove() {
    if (!(await confirm({ title: `Delete “${doc.name}”?`, body: 'This removes the document and its earlier versions, and takes it out of any share links and checklists. It cannot be undone.', confirmLabel: 'Delete document', danger: true }))) return;
    try { await api.del(`/documents/${id}`); toast('Document deleted.'); navigate('/vault'); } catch (e) { setError(e.message); }
  }

  if (!doc || !form) return <><ErrorNote error={error} /><Skeleton rows={6} /></>;
  const s = docStatus(doc);
  const reading = doc.ocrStatus === 'pending';

  return (
    <>
      <p className="crumb"><Link to="/vault">Documents</Link></p>
      <header className="page-head"><h1>{doc.name}</h1><Chip tone={s.tone}>{s.text}</Chip></header>
      <ErrorNote error={error} />
      <div className="detail">
        <div className="preview">
          {!preview ? <p className="muted">Loading preview…</p> : preview.mime === 'application/pdf'
            ? <iframe title={`Preview of ${doc.name}`} src={preview.url} />
            : <img alt={`Preview of ${doc.name}`} src={preview.url} />}
        </div>
        <div className="panel">
          <h2>What DocNest found</h2>
          {reading && <p className="muted">Reading the document. This page updates when it is done.</p>}
          {doc.ocrNote && <p className="callout">{doc.ocrNote}</p>}
          {doc.fields?.ambiguousDates && <p className="callout">Some dates could be read two ways (day/month or month/day). DocNest assumed day first. Check them below.</p>}
          {!reading && doc.classification?.confidence > 0 && <p className="muted">Looks like: {types[doc.docType] || doc.docType} (match strength {Math.round(doc.classification.confidence * 100)}%, from: {doc.classification.matched.join(', ')})</p>}
          <label>Name<input value={form.name} onChange={set('name')} /></label>
          <label>Document type
            <select value={form.docType} onChange={set('docType')}>
              {Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Category<input value={form.category} onChange={set('category')} /></label>
          <div className="pair">
            <label>Issue date<input type="date" value={form.issueDate} onChange={set('issueDate')} /></label>
            <label>Expiry date<input type="date" value={form.expiryDate} onChange={set('expiryDate')} /></label>
          </div>
          <div className="actions">
            <button className="primary" onClick={() => save(true)} disabled={reading}>{doc.confirmed ? 'Save and keep confirmed' : 'Confirm details'}</button>
            <button onClick={() => save(false)} disabled={reading}>Save without confirming</button>
          </div>
          <small className="muted">Applications only treat a document as ready after you confirm it.</small>
        </div>
      </div>

      <section>
        <h2>File</h2>
        <p className="muted">{fmtSize(doc.size)}, uploaded as {doc.originalName}. SHA-256 <code>{doc.sha256.slice(0, 16)}…</code></p>
        <div className="actions">
          <button onClick={() => saveFile(`/documents/${id}/file?download=1`).catch((e) => setError(e.message))}>Download</button>
          <button onClick={async () => { try { setVerify(await api.get(`/documents/${id}/verify`)); } catch (e) { setError(e.message); } }}>Check integrity</button>
          <button onClick={() => replace.current.click()}>Upload a newer version</button>
          <input ref={replace} type="file" hidden accept="application/pdf,image/jpeg,image/png" onChange={(e) => { if (e.target.files[0]) replaceFile(e.target.files[0]); e.target.value = ''; }} />
          <button className="danger" onClick={remove}>Delete</button>
        </div>
        {verify && (
          <p className={verify.ok ? 'ok' : 'error'} role="status">
            {verify.ok ? `All ${verify.results.length} stored version${verify.results.length === 1 ? '' : 's'} match their recorded fingerprints.` : `Mismatch found in: ${verify.results.filter((r) => !r.ok).map((r) => r.version).join(', ')}.`}
          </p>
        )}
      </section>

      {doc.versions.length > 0 && (
        <section>
          <h2>Earlier versions</h2>
          <ul className="rows">
            {doc.versions.map((v) => (
              <li key={v.index}>
                <span>Version {v.index + 1}, {v.originalName}</span>
                <span className="muted">{fmtDate(v.uploadedAt)}, {fmtSize(v.size)}</span>
                <button className="link" onClick={() => saveFile(`/documents/${id}/file?v=${v.index}&download=1`).catch((e) => setError(e.message))}>Download</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {doc.ocrText && (
        <details className="section">
          <summary>Text DocNest read from this document</summary>
          <pre>{doc.ocrText}</pre>
        </details>
      )}
    </>
  );
}
