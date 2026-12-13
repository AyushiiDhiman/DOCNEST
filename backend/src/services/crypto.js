import crypto from 'node:crypto';

// Envelope encryption: each file gets a random 256-bit data key (DEK).
// The file is encrypted with AES-256-GCM under the DEK; the DEK is wrapped
// under the master key (KEK) and stored beside the file's metadata.
// Blob layout: iv(12) | tag(16) | ciphertext. Wrapped key layout is the same.
export function encrypt(plain, kek) {
  const dek = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const blob = Buffer.concat([iv, c.getAuthTag(), ct]);

  const kiv = crypto.randomBytes(12);
  const kc = crypto.createCipheriv('aes-256-gcm', kek, kiv);
  const wrapped = Buffer.concat([kc.update(dek), kc.final()]);
  const wrappedKey = Buffer.concat([kiv, kc.getAuthTag(), wrapped]).toString('base64');
  return { blob, wrappedKey };
}

export function decrypt(blob, wrappedKey, kek) {
  const w = Buffer.from(wrappedKey, 'base64');
  const kd = crypto.createDecipheriv('aes-256-gcm', kek, w.subarray(0, 12));
  kd.setAuthTag(w.subarray(12, 28));
  const dek = Buffer.concat([kd.update(w.subarray(28)), kd.final()]);
  const d = crypto.createDecipheriv('aes-256-gcm', dek, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const hmacHex = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest('hex');
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
export const randomKey = () => crypto.randomBytes(16).toString('hex');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
