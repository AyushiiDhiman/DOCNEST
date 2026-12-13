import { config } from '../config.js';
import { createStorage } from './storage.js';
import { encrypt, decrypt, sha256, hmacHex, randomKey, safeEqual } from './crypto.js';

const storage = await createStorage(config);
export const storageName = storage.name;

const fingerprint = (hash, key, size) => hmacHex(config.integrityKey, `${hash}:${key}:${size}`);

// Encrypts a file, stores it, and returns the record to keep in MongoDB.
// The HMAC binds the hash to the storage key and size, so an attacker who can
// edit the database cannot swap a file and its hash without the integrity key.
export async function seal(buf) {
  const storageKey = randomKey();
  const { blob, wrappedKey } = encrypt(buf, config.masterKey);
  await storage.put(storageKey, blob);
  const hash = sha256(buf);
  return { storageKey, wrappedKey, sha256: hash, hmac: fingerprint(hash, storageKey, buf.length), size: buf.length };
}

// Returns { plain, ok }. ok=false when the ciphertext was altered (AES-GCM
// authentication fails), or the plaintext hash or HMAC no longer match.
export async function open(rec) {
  try {
    const plain = decrypt(await storage.get(rec.storageKey), rec.wrappedKey, config.masterKey);
    const ok = sha256(plain) === rec.sha256 && safeEqual(fingerprint(rec.sha256, rec.storageKey, plain.length), rec.hmac);
    return { plain: ok ? plain : null, ok };
  } catch {
    return { plain: null, ok: false };
  }
}

export const discard = (rec) => storage.del(rec.storageKey).catch(() => {});

export function sniff(buf) {
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}
export { EXT } from './mime.js';
