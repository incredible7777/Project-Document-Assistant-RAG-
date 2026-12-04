import express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  computeFileHash,
  deriveAuthorityRank,
  enqueueDocument,
  getQueueLength,
  replaceDocumentRecord,
  syncPendingEmbeddings,
} from '../services/indexer.js';

const router = express.Router();

fs.mkdirSync(config.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.uploadDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf')
    ) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are accepted'));
    }
  },
});

const uploadMetaSchema = z.object({
  doc_code: z.string().trim().min(1, 'Doc Code is required').max(60),
  title: z.string().trim().min(1, 'Document Title is required').max(200),
  doc_type: z.enum([
    'contract_conditions',
    'technical_spec',
    'quality_manual',
    'circular',
    'minutes',
    'field_order',
    'other',
  ]),
  issue_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Issue Date must be YYYY-MM-DD'),
  effective_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective Date must be YYYY-MM-DD'),
  package_scope: z.string().trim().min(1).default('all'),
  amends_doc_code: z.string().optional().nullable(),
  amends_clause: z.string().optional().nullable(),
});

// List documents visible to the authenticated user (RBAC enforced!)
router.get('/', requireAuth, async (req, res) => {
  try {
    const includeHistory =
      req.query.includeHistory === 'true' && req.user.role === 'admin';
    const params = [];
    const conditions = [];

    if (!includeHistory) {
      conditions.push(`d.is_active = TRUE`);
    }

    if (req.user.role !== 'admin' && req.user.role !== 'head_office') {
      params.push(req.user.assigned_packages || []);
      conditions.push(
        `(d.package_scope = 'all' OR d.package_scope = ANY($${params.length}::text[]))`
      );
    }

    const whereSql =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT d.*,
              (SELECT COUNT(*)::int FROM document_chunks c WHERE c.document_id = d.id) AS chunk_count
       FROM documents d
       ${whereSql}
       ORDER BY d.is_active DESC, d.effective_date DESC, d.doc_code ASC`,
      params
    );

    return res.json({
      documents: result.rows,
      queueLength: getQueueLength(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Upload a new PDF document (Admin only)
router.post(
  '/',
  requireAuth,
  requireRole('admin'),
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'PDF file is required' });
      }

      const parsed = uploadMetaSchema.safeParse({
        ...req.body,
        amends_doc_code: req.body.amends_doc_code?.trim() || null,
        amends_clause: req.body.amends_clause?.trim() || null,
      });

      if (!parsed.success) {
        fs.rmSync(req.file.path, { force: true });
        const details = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'field'}: ${i.message}`)
          .join('; ');
        return res.status(400).json({
          error: `Invalid document metadata (${details})`,
          details: parsed.error.flatten(),
        });
      }

      const meta = parsed.data;
      const fileHash = computeFileHash(req.file.path);

      const ins = await query(
        `INSERT INTO documents (
           doc_code, title, doc_type, authority_rank, issue_date, effective_date,
           package_scope, amends_doc_code, amends_clause, filename, file_path,
           file_hash, version, is_active, status, uploaded_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,TRUE,'queued',$13)
         RETURNING *`,
        [
          meta.doc_code.trim(),
          meta.title.trim(),
          meta.doc_type,
          deriveAuthorityRank(meta.doc_type),
          meta.issue_date,
          meta.effective_date,
          meta.package_scope.trim(),
          meta.amends_doc_code || null,
          meta.amends_clause || null,
          req.file.originalname,
          req.file.path,
          fileHash,
          req.user.id,
        ]
      );

      const doc = ins.rows[0];
      enqueueDocument(doc.id);

      return res.status(202).json({ document: doc });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
);

// Replace an existing document with a corrected version (Admin only)
router.post(
  '/:id/replace',
  requireAuth,
  requireRole('admin'),
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'Corrected PDF file is required' });
      }

      const fileHash = computeFileHash(req.file.path);
      const newDoc = await replaceDocumentRecord(
        req.params.id,
        {
          doc_code: req.body.doc_code?.trim(),
          title: req.body.title?.trim(),
          doc_type: req.body.doc_type?.trim(),
          issue_date: req.body.issue_date?.trim(),
          effective_date: req.body.effective_date?.trim(),
          package_scope: req.body.package_scope?.trim(),
          amends_doc_code: req.body.amends_doc_code?.trim() || undefined,
          amends_clause: req.body.amends_clause?.trim() || undefined,
          filename: req.file.originalname,
          file_path: req.file.path,
          file_hash: fileHash,
        },
        req.user.id
      );

      return res.status(202).json({ document: newDoc });
    } catch (err) {
      fs.rmSync(req.file?.path || '', { force: true });
      return res.status(400).json({ error: err.message });
    }
  }
);

// Sync missing vector embeddings (Admin only)
router.post(
  '/sync-embeddings',
  requireAuth,
  requireRole('admin'),
  async (_req, res) => {
    try {
      const result = await syncPendingEmbeddings();
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
);

// Stream PDF binary for citation PDF viewer (RBAC enforced!)
router.get('/:id/file', requireAuth, async (req, res) => {
  try {
    const result = await query(`SELECT * FROM documents WHERE id = $1`, [
      req.params.id,
    ]);
    const doc = result.rows[0];
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (
      req.user.role !== 'admin' &&
      req.user.role !== 'head_office' &&
      doc.package_scope !== 'all' &&
      !(req.user.assigned_packages || []).includes(doc.package_scope)
    ) {
      return res.status(403).json({ error: 'Access denied to this package document' });
    }

    let resolvedPath = doc.file_path;
    if (!fs.existsSync(resolvedPath)) {
      const sampleFallback = path.join(config.sampleDataDir, 'pdfs', doc.filename);
      if (fs.existsSync(sampleFallback)) {
        resolvedPath = sampleFallback;
      } else {
        return res.status(404).json({ error: 'PDF file missing on disk' });
      }
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${path.basename(doc.filename)}"`
    );
    return fs.createReadStream(resolvedPath).pipe(res);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Delete document (Admin only)
router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const result = await query(
      `DELETE FROM documents WHERE id = $1 RETURNING file_path`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }
    const fp = result.rows[0].file_path;
    if (fp && fs.existsSync(fp)) {
      fs.rmSync(fp, { force: true });
    }
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
