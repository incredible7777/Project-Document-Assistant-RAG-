import pg from 'pg';
import dns from 'dns';
import { config } from './config.js';

// Prefer IPv4 on cloud hosts like Render where outbound IPv6 is unavailable
dns.setDefaultResultOrder('ipv4first');

const { Pool } = pg;

const isLocalDb =
  config.databaseUrl.includes('localhost') ||
  config.databaseUrl.includes('127.0.0.1') ||
  config.databaseUrl.includes('@db:');

function normalizeConnectionString(rawUrl) {
  if (isLocalDb) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    // Avoid pg-connection-string overriding rejectUnauthorized: false on sslmode=require
    parsed.searchParams.delete('sslmode');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function getSanitizedDbTarget() {
  try {
    const parsed = new URL(config.databaseUrl);
    return `${parsed.hostname}:${parsed.port || 5432}/${parsed.pathname.replace(/^\//, '')}`;
  } catch {
    return 'invalid-database-url';
  }
}

export const pool = new Pool({
  connectionString: normalizeConnectionString(config.databaseUrl),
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
