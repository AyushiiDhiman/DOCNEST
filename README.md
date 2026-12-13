# DocNest: document vault for college students

DocNest helps a student assemble an application (scholarship, internship, admission, placement) from documents they already hold. It reads each document, checks the application's checklist against what is in the vault, flags anything missing or expiring before the deadline, and exports each file at the size the portal needs.

Stack: React (Vite), Node.js and Express, **PostgreSQL**, local disk or AWS S3, Tesseract OCR (tesseract.js), pdf.js, sharp and pdf-lib.

## Run it

Needs Node 20+ and PostgreSQL 14+.

**1. Get PostgreSQL** (pick one)
- *Installed on your PC (Windows):* install PostgreSQL from postgresql.org with the defaults and remember the password you set for the `postgres` user. Then create the database:
  `& "C:\Program Files\PostgreSQL\16\bin\createdb.exe" -U postgres docnest`
- *Docker:* `docker compose up -d` (creates a `docnest` database; password `postgres`).
- *Hosted:* a free Neon or Supabase database. Copy its connection string.

**2. Backend**
```bash
cd backend
cp .env.example .env      # Windows: copy .env.example .env
# edit .env: set DATABASE_URL and the three secrets (the command to generate them is in the file)
npm install
npm test                  # unit tests; the database tests are skipped unless TEST_DATABASE_URL is set
npm run dev               # http://localhost:4000 (creates the tables on first start)
```

**3. Frontend** (second terminal)
```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
```

The first image upload downloads Tesseract English and Hindi data, so it is slow once and needs internet. Set `OCR_IMAGES=off` to skip image reading. Use synthetic or sample documents only. Do not upload real Aadhaar or biometric data.

## Tests

```bash
# Unit tests only (no database):
npm test
# Everything, including the end-to-end API tests. This DROPS and recreates the public
# schema of that database, so use a throwaway one whose name contains "test":
createdb docnest_test
TEST_DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/docnest_test npm test
```
PowerShell: `$env:TEST_DATABASE_URL="postgres://postgres:YOUR_PASSWORD@localhost:5432/docnest_test"; npm test`

The end-to-end suite covers registration and login, upload and reading, search, per-user isolation (another user cannot read, edit, delete, share or export your files), checklists and the gap check, exports at exact sizes, share links (view-only, revoke, expiry), version history, reminders, file tampering, hash swapping in the database, audit-log tampering, parallel audit writes, and cascading deletes.

## What is built

| Area | Implemented |
| --- | --- |
| Accounts | Register, login, JWT (12 h), bcrypt cost 12, login rate limit, per-user data isolation on every query |
| Vault | Upload PDF/JPG/PNG (magic-byte check, 10 MB), search by name and extracted text, rename, preview, download, delete, exact-duplicate detection (unique index on owner + SHA-256) |
| Intelligence | OCR for images, pdf.js text extraction for PDFs, rule-based classifier, issue and expiry date extraction, mandatory user confirmation |
| Applications | Four templates plus a custom checklist builder, gap check (missing, expired, expires before deadline, unconfirmed), auto-fill, per-item format profiles, single export, merge to one PDF with a size limit |
| Lifecycle | Expiry and deadline reminders (computed live), version history, replace with a newer file |
| Sharing | Named purpose, view-only or download, expiry, revoke, access history; only a hash of the link token is stored |
| Security | Envelope encryption (AES-256-GCM, per-file key wrapped by a master key), SHA-256 plus HMAC fingerprint, integrity check on every serve, hash-chained audit log written in the same transaction as the action, helmet, CORS allow-list, input validation |

## Why PostgreSQL

The data is relational: users own documents, checklist items point at documents, share links cover several documents. `backend/src/schema.sql` enforces this with foreign keys, so deleting a document removes its versions and share entries and clears checklist links in one transaction. Other uses: a unique `(owner, sha256)` index for duplicates, a unique `(user, seq)` key so two writers cannot claim the same audit position, check constraints on statuses and dates, and a generated `tsvector` column with a GIN index for search.

## Design decisions to defend

- **Encryption versus OCR.** The server must see plaintext once, at upload, to read the document. Files are encrypted before storage and decrypted only to serve or export. This protects against a leaked disk or bucket but not against a compromised running server. Full client-side encryption would remove server-side OCR.
- **Integrity.** The stored hash is bound to the storage key and size with an HMAC under a separate key, so someone who can edit the database cannot swap a file and its hash. AES-GCM also rejects altered ciphertext.
- **Audit log.** Each entry hashes the previous one. Editing or deleting an old entry is detected; deleting only the newest entries is not, unless the latest hash is anchored somewhere the database admin cannot write.
- **Classifier.** Rules first. Add scikit-learn only if it beats this baseline on a held-out test set.

## Known limits

- **Tested here:** the API against a real PostgreSQL 16 (end-to-end suite above) and the built frontend in headless Chromium against that API (screens, dark mode, phone layout, confirm dialog and toast). **Not tested:** Tesseract reading of images (its language data could not be downloaded in the test environment), the S3 driver, inline PDF preview, uploading through the browser's file picker or drag and drop, and Windows.
- Scanned PDFs have no text layer, so they are not read. Ask students to upload pages as images.
- OCR runs in the web process, one job at a time. A job queue (BullMQ) is the production answer.
- Existing PDFs cannot be shrunk, only images; oversized PDFs get a clear error.
- Reminders show in the app. Email or push needs a scheduler and a mail service.
- MFA, password reset and email verification are not implemented.
- Templates and format profiles (`backend/src/data`) are illustrative. Verify each against the real portal before relying on it.
- `npm audit` reports an advisory in `zod` (memory use on huge arrays). Request bodies are capped at 100 KB, so the risk is low; revisit before deploying publicly.

## Before you call it done (evaluation)

1. Build a labelled set of synthetic documents (include phone photos, skew, low resolution, Hindi and English text). Keep a test split untouched until the end.
2. Report OCR error rate, classification accuracy with a confusion matrix, and exact-match accuracy of extracted dates, each against the baseline in the proposal's section 8.
3. Interview 10 to 15 students and run the usability test from section 9 of the proposal. The app is only worth defending if that evidence supports the problem.
