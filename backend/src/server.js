import { config } from './config.js';
import { pool, migrate, dbTarget } from './db.js';
import { storageName } from './services/vault.js';
import { createApp } from './app.js';

try {
  await migrate();
} catch (e) {
  console.error(`\nCould not connect to PostgreSQL at ${dbTarget()}.`);
  console.error(`Reason: ${e.code || ''} ${e.message}`);
  console.error('Check that PostgreSQL is running and that DATABASE_URL in backend/.env is correct.\n');
  await pool.end().catch(() => {});
  process.exit(1);
}

createApp().listen(config.port, () => {
  console.log(`DocNest API on http://localhost:${config.port} (database: ${dbTarget()}, storage: ${storageName})`);
});
