import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

const isLocalDb =
  config.databaseUrl.includes('localhost') ||
  config.databaseUrl.includes('127.0.0.1') ||
  config.databaseUrl.includes('@db:');

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export function toPgVector(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  return `[${values.map((v) => Number(v).toFixed(6)).join(',')}]`;
}
