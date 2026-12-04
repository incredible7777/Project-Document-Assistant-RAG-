import crypto from 'crypto';
import fs from 'fs';
import { config, hasValidGeminiKey } from '../config.js';
import { query, toPgVector, withTransaction } from '../db.js';
import { extractPdfPages } from './pdfParser.js';
import { chunkExtractedPages } from './chunker.js';
import { embedText } from './gemini.js';

const jobQueue = [];
let workerRunning = false;

export function computeFileHash(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function deriveAuthorityRank(docType) {
  switch (docType) {
    case 'contract_conditions':
    case 'technical_spec':
    case 'quality_manual':
    case 'circular':
      return 3;
    case 'field_order':
      return 2;
    case 'minutes':
    case 'other':
    default:
      return 1;
  }
}

export function enqueueDocument(documentId) {
  if (!jobQueue.includes(documentId)) {
    jobQueue.push(documentId);
  }
  void processQueue();
}

async function processQueue() {
  if (workerRunning) return;
  workerRunning = true;

  try {
    while (jobQueue.length > 0) {
      const docId = jobQueue.shift();
      await indexSingleDocument(docId);
    }
  } finally {
    workerRunning = false;
  }
}

export async function indexSingleDocument(documentId) {
  try {
    const docRes = await query(
      `SELECT * FROM documents WHERE id = $1`,
      [documentId]
    );
    const doc = docRes.rows[0];
    if (!doc || !doc.is_active) return;

    await query(
      `UPDATE documents SET status = 'processing', status_reason = NULL, updated_at = NOW() WHERE id = $1`,
      [documentId]
    );

    const { pageCount, pages } = await extractPdfPages(doc.file_path);
    const ocrPages = pages.filter((p) => p.ocrUsed).map((p) => p.pageNumber);
    const chunks = chunkExtractedPages(pages, doc);

    if (chunks.length === 0) {
      throw new Error('No extractable text or OCR content found in PDF');
    }

    const canEmbed = hasValidGeminiKey();
    const embeddings = [];

    for (const chunk of chunks) {
      if (canEmbed) {
        try {
          const textForEmbed = [
            doc.doc_code,
            doc.title,
            chunk.clause_ref ? `Clause ${chunk.clause_ref}` : '',
            chunk.section_title || '',
            chunk.content,
          ]
            .filter(Boolean)
            .join('\n');
          const vec = await embedText(textForEmbed);
          embeddings.push(toPgVector(vec));
        } catch (err) {
          console.warn(
            `[indexer] Embedding failed for ${doc.doc_code} chunk ${chunk.chunk_index}: ${err.message}`
          );
          embeddings.push(null);
        }
      } else {
        embeddings.push(null);
      }
    }

    const allEmbedded = canEmbed && embeddings.every((e) => e !== null);
    const embeddingStatus = allEmbedded
      ? 'ready'
      : canEmbed
      ? 'pending'
      : 'pending';

    await withTransaction(async (client) => {
      await client.query(`DELETE FROM document_chunks WHERE document_id = $1`, [
        documentId,
      ]);

      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        await client.query(
          `INSERT INTO document_chunks (
             document_id, chunk_index, page_number, chunk_type,
             clause_ref, section_title, content, table_json, ocr_used, embedding
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector)`,
          [
            documentId,
            c.chunk_index,
            c.page_number,
            c.chunk_type,
            c.clause_ref,
            c.section_title,
            c.content,
            c.table_json ? JSON.stringify(c.table_json) : null,
            c.ocr_used,
            embeddings[i],
          ]
        );
      }

      await client.query(
        `UPDATE documents
         SET status = 'ready',
             status_reason = NULL,
             page_count = $2,
             ocr_pages = $3,
             embedding_status = $4,
             updated_at = NOW()
         WHERE id = $1`,
        [documentId, pageCount, ocrPages, embeddingStatus]
      );
    });

    console.log(
      `[indexer] Indexed ${doc.doc_code} (${chunks.length} chunks, ${pageCount} pages, OCR pages: [${ocrPages.join(',')}], embeddings: ${embeddingStatus})`
    );
  } catch (err) {
    console.error(`[indexer] Failed indexing ${documentId}:`, err);
    await query(
      `UPDATE documents SET status = 'failed', status_reason = $2, updated_at = NOW() WHERE id = $1`,
      [documentId, err.message || 'Unknown indexing error']
    );
  }
}

/**
 * Atomically replaces an existing document with a corrected version:
 * - Hard-deletes all chunks of the old document so zero stale text remains
 * - Marks old document inactive + status = 'replaced'
 * - Creates the new version and enqueues it for indexing
 */
export async function replaceDocumentRecord(oldDocId, newDocMeta, uploadedBy) {
  const newDoc = await withTransaction(async (client) => {
    const oldRes = await client.query(
      `SELECT * FROM documents WHERE id = $1 AND is_active = TRUE`,
      [oldDocId]
    );
    const oldDoc = oldRes.rows[0];
    if (!oldDoc) {
      throw new Error('Target document to replace not found or already replaced');
    }

    const insertRes = await client.query(
      `INSERT INTO documents (
         doc_code, title, doc_type, authority_rank, issue_date, effective_date,
         package_scope, amends_doc_code, amends_clause, filename, file_path,
         file_hash, version, is_active, status, uploaded_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,'queued',$14)
       RETURNING *`,
      [
        newDocMeta.doc_code || oldDoc.doc_code,
        newDocMeta.title || oldDoc.title,
        newDocMeta.doc_type || oldDoc.doc_type,
        deriveAuthorityRank(newDocMeta.doc_type || oldDoc.doc_type),
        newDocMeta.issue_date || oldDoc.issue_date,
        newDocMeta.effective_date || oldDoc.effective_date,
        newDocMeta.package_scope || oldDoc.package_scope,
        newDocMeta.amends_doc_code ?? oldDoc.amends_doc_code,
        newDocMeta.amends_clause ?? oldDoc.amends_clause,
        newDocMeta.filename,
        newDocMeta.file_path,
        newDocMeta.file_hash,
        oldDoc.version + 1,
        uploadedBy || null,
      ]
    );

    const created = insertRes.rows[0];

    // Hard-delete all chunks of the old version so old text can NEVER be retrieved
    await client.query(`DELETE FROM document_chunks WHERE document_id = $1`, [
      oldDoc.id,
    ]);

    await client.query(
      `UPDATE documents
       SET is_active = FALSE,
           status = 'replaced',
           replaced_by = $2,
           status_reason = 'Replaced by newer version',
           updated_at = NOW()
       WHERE id = $1`,
      [oldDoc.id, created.id]
    );

    return created;
  });

  enqueueDocument(newDoc.id);
  return newDoc;
}

/**
 * Generates embeddings for any active ready chunks missing vectors when GEMINI_API_KEY is present.
 */
export async function syncPendingEmbeddings() {
  if (!hasValidGeminiKey()) return { synced: 0 };

  const pendingRes = await query(
    `SELECT c.id, c.content, c.clause_ref, c.section_title, d.doc_code, d.title, d.id AS document_id
     FROM document_chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE d.is_active = TRUE AND d.status = 'ready' AND c.embedding IS NULL
     LIMIT 100`
  );

  let synced = 0;
  for (const row of pendingRes.rows) {
    try {
      const textForEmbed = [
        row.doc_code,
        row.title,
        row.clause_ref ? `Clause ${row.clause_ref}` : '',
        row.section_title || '',
        row.content,
      ]
        .filter(Boolean)
        .join('\n');
      const vec = await embedText(textForEmbed);
      await query(
        `UPDATE document_chunks SET embedding = $2::vector WHERE id = $1`,
        [row.id, toPgVector(vec)]
      );
      synced++;
    } catch (err) {
      console.warn(`[syncPendingEmbeddings] Skipped chunk ${row.id}: ${err.message}`);
    }
  }

  await query(
    `UPDATE documents d
     SET embedding_status = 'ready'
     WHERE d.is_active = TRUE AND d.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM document_chunks c WHERE c.document_id = d.id AND c.embedding IS NULL
       )`
  );

  return { synced };
}

export function getQueueLength() {
  return jobQueue.length + (workerRunning ? 1 : 0);
}
