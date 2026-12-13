import fs from 'node:fs/promises';
import path from 'node:path';

const KEY = /^[a-f0-9]{32}$/;
const check = (k) => { if (!KEY.test(k)) throw new Error('Invalid storage key'); return k; };

function localDriver(dir) {
  const root = path.resolve(dir);
  const file = (k) => path.join(root, check(k));
  return {
    name: 'local',
    async put(k, buf) { await fs.mkdir(root, { recursive: true }); await fs.writeFile(file(k), buf, { mode: 0o600 }); },
    async get(k) { return fs.readFile(file(k)); },
    async del(k) { await fs.rm(file(k), { force: true }); },
  };
}

async function s3Driver(bucket, region) {
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({ region });
  return {
    name: 's3',
    async put(k, buf) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: check(k), Body: buf, ServerSideEncryption: 'AES256', ContentType: 'application/octet-stream' }));
    },
    async get(k) {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: check(k) }));
      return Buffer.from(await r.Body.transformToByteArray());
    },
    async del(k) { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: check(k) })); },
  };
}

// Files are already encrypted by the app before they reach either driver.
// S3 server-side encryption is a second, independent layer.
export async function createStorage(cfg) {
  return cfg.s3Bucket ? s3Driver(cfg.s3Bucket, cfg.s3Region) : localDriver(cfg.storageDir);
}
