import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrorNote, Skeleton } from '../ui.jsx';

const LABEL = {
  register: 'Account created', login: 'Signed in', login_failed: 'Failed sign-in attempt', upload: 'Uploaded a document', update: 'Edited a document', delete: 'Deleted a document',
  view: 'Viewed a document', download: 'Downloaded a document', replace: 'Uploaded a new version', verify: 'Checked file integrity', integrity_failure: 'Integrity check failed',
  bundle_create: 'Created an application', bundle_delete: 'Deleted an application', export: 'Exported files', share_create: 'Created a share link', share_revoke: 'Revoked a share link',
  share_open: 'Share link opened', share_view: 'Shared document viewed', share_download: 'Shared document downloaded',
};

export default function Audit() {
  const [entries, setEntries] = useState(null);
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { api.get('/audit?limit=100').then((r) => setEntries(r.entries)).catch((e) => setError(e.message)); }, []);

  return (
    <>
      <header className="page-head"><h1>Activity</h1></header>
      <ErrorNote error={error} />
      <div className="actions">
        <button onClick={async () => { try { setCheck(await api.get('/audit/verify')); } catch (e) { setError(e.message); } }}>Verify activity log</button>
      </div>
      {check && (
        <p className={check.ok ? 'ok' : 'error'} role="status">
          {check.ok ? `The log is intact (${check.count} entries chained together).` : `The log was altered at entry ${check.brokenAt} (${check.reason}).`}
        </p>
      )}
      <p className="muted">Each entry is linked to the one before it by a hash, so editing or removing an old entry breaks the chain. Removing only the newest entries cannot be detected this way.</p>
      {!entries && !error && <Skeleton rows={5} />}
      {entries && (
        <div className="scroll"><table className="table">
          <thead><tr><th>#</th><th>When</th><th>What happened</th><th>From</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.seq}>
                <td className="num">{e.seq}</td>
                <td className="num">{new Date(e.ts).toLocaleString('en-IN')}</td>
                <td>{LABEL[e.action] || e.action}</td>
                <td className="muted">{e.meta?.ip}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
