import { query } from '../db.js';
import { buildAccessControlFilter } from './retriever.js';

/**
 * Pure amendment resolution logic:
 * Given base chunks and active circular chunks (already RBAC + as_on_date filtered),
 * pairs amended clauses with their latest amending circular and builds AmendmentNotices.
 */
export function resolveAmendmentPairs(chunks, amendingChunks) {
  const combinedMap = new Map();
  for (const c of chunks) {
    combinedMap.set(c.id, { ...c, superseded: false });
  }
  for (const ac of amendingChunks) {
    if (!combinedMap.has(ac.id)) {
      combinedMap.set(ac.id, { ...ac, superseded: false });
    }
  }

  const allChunks = Array.from(combinedMap.values());
  const notices = [];
  const seenNoticeKey = new Set();

  // Group circulars by target (amends_doc_code, amends_clause)
  const circularsByTarget = new Map();
  for (const c of allChunks) {
    if (c.amends_doc_code && c.amends_clause) {
      const key = `${c.amends_doc_code}::${c.amends_clause}`.toUpperCase();
      if (!circularsByTarget.has(key)) circularsByTarget.set(key, []);
      circularsByTarget.get(key).push(c);
    }
  }

  for (const [, list] of circularsByTarget) {
    list.sort((a, b) => String(b.effective_date).localeCompare(String(a.effective_date)));
  }

  for (const chunk of allChunks) {
    if (!chunk.clause_ref || chunk.amends_doc_code) continue;
    const key = `${chunk.doc_code}::${chunk.clause_ref}`.toUpperCase();
    const circulars = circularsByTarget.get(key);
    if (circulars && circulars.length > 0) {
      const latest = circulars[0];
      chunk.superseded = true;
      const noticeKey = `${key}->${latest.doc_code}`;
      if (!seenNoticeKey.has(noticeKey)) {
        seenNoticeKey.add(noticeKey);
        notices.push({
          base_doc_code: chunk.doc_code,
          base_clause: chunk.clause_ref,
          base_effective_date: chunk.effective_date,
          amended_by_doc_code: latest.doc_code,
          amended_effective_date: latest.effective_date,
          summary: `${latest.doc_code} (effective ${latest.effective_date}) amends ${chunk.doc_code} Clause ${chunk.clause_ref}`,
        });
      }
    }
  }

  // Sort so latest amending circulars appear alongside or above superseded base clauses
  allChunks.sort((a, b) => {
    if (a.superseded !== b.superseded) return a.superseded ? 1 : -1;
    return (b.score || 0) - (a.score || 0);
  });

  return {
    chunks: allChunks,
    amendmentsApplied: notices,
  };
}

/**
 * Fetches any active circulars targeting retrieved chunks (or base clauses targeted by retrieved circulars)
 * strictly enforcing RBAC and as_on_date inside SQL.
 */
export async function enrichWithAmendments({ chunks, user, asOnDate = null }) {
  if (chunks.length === 0) {
    return { chunks: [], amendmentsApplied: [] };
  }

  const rbac = buildAccessControlFilter(user, asOnDate, 1);
  const extraChunks = [];

  // 1. If a base clause was retrieved, pull any active circular amending (doc_code, clause_ref)
  const targets = chunks
    .filter((c) => c.clause_ref && !c.amends_doc_code)
    .map((c) => ({ doc_code: c.doc_code, clause_ref: c.clause_ref }));

  for (const t of targets) {
    const idx = rbac.nextParamIdx;
    const sql = `
      SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
             d.issue_date::text, d.effective_date::text, d.package_scope,
             d.amends_doc_code, d.amends_clause
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE ${rbac.whereSql}
        AND UPPER(d.amends_doc_code) = UPPER($${idx})
        AND UPPER(d.amends_clause) = UPPER($${idx + 1})
      ORDER BY d.effective_date DESC, c.page_number ASC
      LIMIT 4
    `;
    const res = await query(sql, [...rbac.params, t.doc_code, t.clause_ref]);
    for (const row of res.rows) {
      extraChunks.push({ ...row, score: 2.5, match_reason: 'amendment' });
    }
  }

  // 2. If a circular was retrieved directly, pull the base clause too so the LLM can state "what changed"
  const circulars = chunks.filter((c) => c.amends_doc_code && c.amends_clause);
  for (const cir of circulars) {
    const idx = rbac.nextParamIdx;
    const sql = `
      SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
             d.issue_date::text, d.effective_date::text, d.package_scope,
             d.amends_doc_code, d.amends_clause
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE ${rbac.whereSql}
        AND UPPER(d.doc_code) = UPPER($${idx})
        AND (UPPER(c.clause_ref) = UPPER($${idx + 1}) OR c.content ~* $${idx + 2})
      ORDER BY c.page_number ASC
      LIMIT 2
    `;
    const escaped = cir.amends_clause.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const res = await query(sql, [
      ...rbac.params,
      cir.amends_doc_code,
      cir.amends_clause,
      `\\y${escaped}\\y`,
    ]);
    for (const row of res.rows) {
      extraChunks.push({ ...row, score: 1.8, match_reason: 'amendment' });
    }
  }

  return resolveAmendmentPairs(chunks, extraChunks);
}

/**
 * Variant D: Detects when two documents of the SAME doc_type / authority_rank
 * disagree on the same clause or rule and neither amends the other.
 */
export function detectSameRankDisagreements(chunks) {
  const pairs = [];
  const seen = new Set();

  for (let i = 0; i < chunks.length; i++) {
    for (let j = i + 1; j < chunks.length; j++) {
      const a = chunks[i];
      const b = chunks[j];

      if (a.document_id === b.document_id) continue;
      if (a.doc_type !== b.doc_type || a.authority_rank !== b.authority_rank) continue;

      // Neither amends the other
      const aAmendsB =
        a.amends_doc_code &&
        a.amends_doc_code.toUpperCase() === b.doc_code.toUpperCase();
      const bAmendsA =
        b.amends_doc_code &&
        b.amends_doc_code.toUpperCase() === a.doc_code.toUpperCase();
      if (aAmendsB || bAmendsA) continue;

      // Same clause reference OR high token overlap with differing numeric values
      const sameClause =
        a.clause_ref &&
        b.clause_ref &&
        a.clause_ref.toUpperCase() === b.clause_ref.toUpperCase();

      const numsA = new Set((a.content.match(/\b\d+(?:\.\d+)?\b/g) || []));
      const numsB = new Set((b.content.match(/\b\d+(?:\.\d+)?\b/g) || []));
      const numbersDiffer =
        numsA.size > 0 &&
        numsB.size > 0 &&
        ([...numsA].some((n) => !numsB.has(n)) || [...numsB].some((n) => !numsA.has(n)));

      if (!sameClause || !numbersDiffer) continue;

      const pairKey = [a.document_id, b.document_id].sort().join('::');
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);

      pairs.push({
        topic_or_clause: a.clause_ref || 'Conflicting Same-Rank Guidance',
        doc_a: {
          doc_code: a.doc_code,
          doc_title: a.doc_title,
          doc_type: a.doc_type,
          issue_date: a.issue_date,
          effective_date: a.effective_date,
          page_number: a.page_number,
          snippet: a.content.slice(0, 260),
        },
        doc_b: {
          doc_code: b.doc_code,
          doc_title: b.doc_title,
          doc_type: b.doc_type,
          issue_date: b.issue_date,
          effective_date: b.effective_date,
          page_number: b.page_number,
          snippet: b.content.slice(0, 260),
        },
      });
    }
  }

  return pairs;
}
