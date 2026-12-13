import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, fetchBlob, saveFile } from '../api.js';
import { ErrorNote, fmtDate, fmtSize, Skeleton } from '../ui.jsx';

export default function PublicShare() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/public/shares/${token}`, { anonymous: true }).then(setData).catch((e) => setError(e.message));
  }, [token]);

  async function view(d) {
    try {
      const { blob } = await fetchBlob(`/public/shares/${token}/files/${d._id}`, { anonymous: true });
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="public">
      <h1>DocNest</h1>
      <ErrorNote error={error} />
      {!data && !error && <Skeleton rows={3} />}
      {data && (
        <>
          <p><strong>{data.owner}</strong> shared these documents with you for: {data.purpose}</p>
          <p className="muted">This link expires on {fmtDate(data.expiresAt)}. Each open is recorded for the owner.</p>
          <ul className="rows">
            {data.documents.map((d) => (
              <li key={d._id}>
                <span>{d.name}</span><span className="muted">{fmtSize(d.size)}</span>
                <button onClick={() => view(d)}>View</button>
                {data.permission === 'download' && <button onClick={() => saveFile(`/public/shares/${token}/files/${d._id}?download=1`, { anonymous: true }).catch((e) => setError(e.message))}>Download</button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
