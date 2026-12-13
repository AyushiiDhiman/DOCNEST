import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from './config.js';
import { requireAuth, errorHandler } from './middleware/util.js';
import auth from './routes/auth.js';
import documents from './routes/documents.js';
import bundles from './routes/bundles.js';
import shares from './routes/shares.js';
import pub from './routes/public.js';
import reminders from './routes/reminders.js';
import auditRoutes from './routes/audit.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '100kb' }));
  app.use(morgan('tiny'));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', auth);
  app.use('/api/public', pub);
  app.use('/api/documents', requireAuth, documents);
  app.use('/api/bundles', requireAuth, bundles);
  app.use('/api/shares', requireAuth, shares);
  app.use('/api/reminders', requireAuth, reminders);
  app.use('/api/audit', requireAuth, auditRoutes);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(errorHandler);
  return app;
}
