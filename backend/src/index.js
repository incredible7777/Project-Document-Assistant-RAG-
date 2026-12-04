import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config, hasValidGeminiKey } from './config.js';
import { getSanitizedDbTarget, query } from './db.js';
import { seedDatabase } from './services/seed.js';
import authRoutes from './routes/auth.js';
import documentRoutes from './routes/documents.js';
import chatRoutes from './routes/chat.js';
import adminRoutes from './routes/admin.js';

const app = express();

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', async (_req, res) => {
  try {
    await query('SELECT 1');
    return res.json({
      status: 'ok',
      geminiConfigured: hasValidGeminiKey(),
      chatModel: config.geminiChatModel,
      embeddingModel: config.geminiEmbeddingModel,
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', error: err.message });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/admin', adminRoutes);

app.use((err, _req, res, _next) => {
  console.error('[express] Unhandled error:', err);
  res.status(400).json({ error: err.message || 'Request failed' });
});

async function start() {
  console.log(`[boot] PostgreSQL target: ${getSanitizedDbTarget()}`);
  // Wait briefly for Postgres if starting alongside Docker Compose
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await query('SELECT 1');
      break;
    } catch (err) {
      const detail =
        err?.errors?.map((e) => e.message || e.code).join(' | ') ||
        err?.message ||
        err?.code ||
        'unknown error';
      console.log(`[boot] Waiting for PostgreSQL (${attempt}/10): ${detail}`);
      await new Promise((r) => setTimeout(r, 2000));
      if (attempt === 10) throw err;
    }
  }

  await seedDatabase();

  app.listen(config.port, () => {
    console.log(
      `[server] Rodic RAG Backend running on http://localhost:${config.port} (Gemini key: ${
        hasValidGeminiKey() ? 'configured' : 'not set'
      })`
    );
  });
}

start().catch((err) => {
  console.error('[boot] Fatal startup error:', err);
  process.exit(1);
});
