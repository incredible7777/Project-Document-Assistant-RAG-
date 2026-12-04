import fs from 'fs';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

function resolveSampleDataDir() {
  if (process.env.SAMPLE_DATA_DIR) {
    return path.resolve(process.cwd(), process.env.SAMPLE_DATA_DIR);
  }
  const containerPath = path.resolve(__dirname, '../sample_data');
  if (fs.existsSync(containerPath)) return containerPath;
  return path.resolve(__dirname, '../../sample_data');
}

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://rodic:rodic_pass@localhost:5432/rodic_rag',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production-rodic-rag',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiChatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
  embeddingDim: Number(process.env.EMBEDDING_DIM || 768),
  uploadDir: path.resolve(__dirname, '..', process.env.UPLOAD_DIR || './storage/pdfs'),
  sampleDataDir: resolveSampleDataDir(),
  autoSeedSampleData: (process.env.AUTO_SEED_SAMPLE_DATA || 'true') === 'true',
  // Gemini 2.5 Flash indicative USD pricing per 1M tokens for Admin telemetry
  inputCostPer1MTokensUsd: 0.3,
  outputCostPer1MTokensUsd: 2.5,
};

export function hasValidGeminiKey() {
  return (
    Boolean(config.geminiApiKey) &&
    config.geminiApiKey !== 'your_gemini_api_key_here'
  );
}

export function estimateCostUsd(promptTokens = 0, completionTokens = 0) {
  const inCost = (promptTokens / 1_000_000) * config.inputCostPer1MTokensUsd;
  const outCost = (completionTokens / 1_000_000) * config.outputCostPer1MTokensUsd;
  return Number((inCost + outCost).toFixed(6));
}
