import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { query } from '../db.js';
import {
  computeFileHash,
  deriveAuthorityRank,
  enqueueDocument,
} from './indexer.js';

const DEMO_USERS = [
  {
    email: 'admin@rodic.in',
    name: 'Project Admin',
    role: 'admin',
    assigned_packages: [],
    password: 'password123',
  },
  {
    email: 'eng.pkg1@rodic.in',
    name: 'Aarav Sharma (Engineer - PKG-1)',
    role: 'engineer',
    assigned_packages: ['PKG-1'],
    password: 'password123',
  },
  {
    email: 'eng.pkg2@rodic.in',
    name: 'Priya Nair (Engineer - PKG-2)',
    role: 'engineer',
    assigned_packages: ['PKG-2'],
    password: 'password123',
  },
  {
    email: 'headoffice@rodic.in',
    name: 'Chief Engineer (Head Office)',
    role: 'head_office',
    assigned_packages: [],
    password: 'password123',
  },
];

async function ensureSchema() {
  const check = await query(`SELECT to_regclass('public.documents') AS tbl`);
  if (check.rows[0]?.tbl) return;

  const candidates = [
    path.resolve(process.cwd(), 'db/init.sql'),
    path.resolve(process.cwd(), '../db/init.sql'),
  ];
  const initPath = candidates.find((p) => fs.existsSync(p));
  if (!initPath) {
    console.warn('[seed] db/init.sql not found; assuming schema already exists.');
    return;
  }
  const sql = fs.readFileSync(initPath, 'utf-8');
  await query(sql);
  console.log('[seed] Initialized PostgreSQL schema from db/init.sql');
}

function restoreMissingSampleFiles(rows) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  for (const doc of rows) {
    if (doc.file_path && fs.existsSync(doc.file_path)) continue;
    const sampleSrc = path.join(config.sampleDataDir, 'pdfs', doc.filename);
    if (fs.existsSync(sampleSrc)) {
      fs.mkdirSync(path.dirname(doc.file_path), { recursive: true });
      fs.copyFileSync(sampleSrc, doc.file_path);
    }
  }
}

export async function seedDatabase() {
  await ensureSchema();

  for (const u of DEMO_USERS) {
    const existing = await query(`SELECT id FROM users WHERE email = $1`, [u.email]);
    if (existing.rows.length === 0) {
      const hash = await bcrypt.hash(u.password, 10);
      await query(
        `INSERT INTO users (email, name, password_hash, role, assigned_packages)
         VALUES ($1, $2, $3, $4, $5)`,
        [u.email, u.name, hash, u.role, u.assigned_packages]
      );
    }
  }

  if (!config.autoSeedSampleData) return;

  const countRes = await query(`SELECT COUNT(*)::int AS cnt FROM documents`);
  if (countRes.rows[0].cnt > 0) {
    // Restore sample PDFs if running on ephemeral container storage (e.g. Render Free)
    const activeRes = await query(
      `SELECT id, filename, file_path, status FROM documents WHERE is_active = TRUE`
    );
    restoreMissingSampleFiles(activeRes.rows);

    // Re-enqueue any documents left queued/processing from an interrupted boot
    for (const row of activeRes.rows) {
      if (row.status === 'queued' || row.status === 'processing') {
        enqueueDocument(row.id);
      }
    }
    return;
  }

  const manifestPath = path.join(config.sampleDataDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.warn(`[seed] No sample manifest found at ${manifestPath}`);
    return;
  }

  fs.mkdirSync(config.uploadDir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

  const adminRes = await query(
    `SELECT id FROM users WHERE role = 'admin' LIMIT 1`
  );
  const adminId = adminRes.rows[0]?.id || null;

  for (const item of manifest) {
    const srcPdf = path.join(config.sampleDataDir, 'pdfs', item.filename);
    if (!fs.existsSync(srcPdf)) continue;

    const destPdf = path.join(config.uploadDir, item.filename);
    fs.copyFileSync(srcPdf, destPdf);
    const fileHash = computeFileHash(destPdf);

    const ins = await query(
      `INSERT INTO documents (
         doc_code, title, doc_type, authority_rank, issue_date, effective_date,
         package_scope, amends_doc_code, amends_clause, filename, file_path,
         file_hash, version, is_active, status, uploaded_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,TRUE,'queued',$13)
       RETURNING id`,
      [
        item.doc_code,
        item.title,
        item.doc_type,
        item.authority_rank || deriveAuthorityRank(item.doc_type),
        item.issue_date,
        item.effective_date,
        item.package_scope || 'all',
        item.amends_doc_code || null,
        item.amends_clause || null,
        item.filename,
        destPdf,
        fileHash,
        adminId,
      ]
    );
    enqueueDocument(ins.rows[0].id);
  }

  console.log(`[seed] Queued ${manifest.length} sample PDFs for indexing.`);
}
