import 'dotenv/config';

const need = (k) => {
  const v = process.env[k];
  if (!v || v.startsWith('change-me') || v.startsWith('64-hex')) throw new Error(`Set ${k} in backend/.env (see .env.example)`);
  return v;
};
const key32 = (k) => {
  const b = Buffer.from(need(k), 'hex');
  if (b.length !== 32) throw new Error(`${k} must be 64 hex characters (32 bytes)`);
  return b;
};

export const config = {
  port: Number(process.env.PORT) || 4000,
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/docnest',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  jwtSecret: need('JWT_SECRET'),
  masterKey: key32('MASTER_KEY_HEX'),
  integrityKey: key32('INTEGRITY_KEY_HEX'),
  storageDir: process.env.STORAGE_DIR || './storage',
  s3Bucket: process.env.S3_BUCKET || '',
  s3Region: process.env.S3_REGION || 'ap-south-1',
  ocrLangs: process.env.OCR_LANGS || 'eng+hin',
  ocrImages: process.env.OCR_IMAGES !== 'off', // 'off' skips Tesseract (PDF text layers are still read)
};
