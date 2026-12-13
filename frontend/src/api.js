const KEY = 'docnest_token';
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

async function request(path, { method = 'GET', body, form, anonymous = false } = {}) {
  const headers = {};
  const t = getToken();
  if (t && !anonymous) headers.Authorization = `Bearer ${t}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (res.status === 401 && !anonymous) { setToken(null); window.dispatchEvent(new Event('docnest:logout')); }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch { /* body was not JSON */ }
    const e = new Error(msg);
    e.status = res.status;
    throw e;
  }
  return res;
}

const json = async (p, o) => { const r = await request(p, o); return r.status === 204 ? null : r.json(); };

export const api = {
  get: (p, o) => json(p, o),
  post: (p, body, o) => json(p, { method: 'POST', body, ...o }),
  patch: (p, body) => json(p, { method: 'PATCH', body }),
  put: (p, body) => json(p, { method: 'PUT', body }),
  del: (p) => json(p, { method: 'DELETE' }),
  upload: (p, file, fields = {}) => {
    const f = new FormData();
    Object.entries(fields).forEach(([k, v]) => v && f.append(k, v)); // text fields first, file last
    f.append('file', file);
    return json(p, { method: 'POST', form: f });
  },
};

export async function fetchBlob(path, opts) {
  const r = await request(path, opts);
  const cd = r.headers.get('Content-Disposition') || '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(cd);
  return { blob: await r.blob(), filename: m ? decodeURIComponent(m[1]) : 'download' };
}

export async function saveFile(path, opts) {
  const { blob, filename } = await fetchBlob(path, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
