import { hasValidGeminiKey } from '../config.js';
import { query, toPgVector } from '../db.js';
import { embedText } from './gemini.js';

/**
 * Pure SQL access-control predicate builder applied inside PostgreSQL BEFORE
 * any passage reaches the LLM.
 */
export function buildAccessControlFilter(user, asOnDate = null, startParamIdx = 1) {
  const params = [];
  const clauses = [
    `d.is_active = TRUE`,
    `d.status = 'ready'`,
  ];

  let idx = startParamIdx;

  // Package-level RBAC enforced in SQL
  if (user.role !== 'admin' && user.role !== 'head_office') {
    const packages = Array.isArray(user.assigned_packages)
      ? user.assigned_packages
      : [];
    clauses.push(`(d.package_scope = 'all' OR d.package_scope = ANY($${idx}::text[]))`);
    params.push(packages);
    idx++;
  }

  // Variant C: "as on" date filter — only documents effective on or before asOnDate
  if (asOnDate) {
    clauses.push(`d.effective_date <= $${idx}::date`);
    params.push(asOnDate);
    idx++;
  }

  return {
    whereSql: clauses.join(' AND '),
    params,
    nextParamIdx: idx,
  };
}

/**
 * Extracts explicit clause identifiers (e.g. 13.3, 4.12.3, 406.3, SG-CBR-1, S-4.1)
 */
export function extractClauseQueries(text) {
  const found = new Set();
  const matches =
    text.match(/\b(?:clause|section|item)?\s*([A-Z]{0,3}-?\d+(?:\.\d+)+|[A-Z]{2,}-[A-Z0-9-]+)\b/gi) ||
    [];
  for (const raw of matches) {
    const cleaned = raw
      .replace(/^(clause|section|item)\s+/i, '')
      .trim()
      .replace(/[.,;!?]+$/, '');
    if (cleaned && /\d/.test(cleaned)) {
      found.add(cleaned);
    }
  }
  return Array.from(found);
}

export function isTableFocusedQuery(text) {
  return /\b(table|frequency|frequencies|tolerance|criteria|iri|straight edge|test|row|column|manual)\b/i.test(
    text
  );
}

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'what', 'which', 'when', 'where', 'who',
  'how', 'does', 'do', 'did', 'for', 'and', 'or', 'of', 'in', 'on', 'to',
  'a', 'an', 'under', 'from', 'by', 'with', 'about', 'can', 'be', 'must',
  'shall', 'say', 'says', 'per', 'between', 'after', 'before', 'many',
]);

export function extractSearchKeywords(text) {
  return (text.toLowerCase().match(/[a-z0-9.%+-]+/g) || [])
    .map((w) => w.replace(/^[.,;:()]+|[.,;:()]+$/g, ''))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export async function retrievePassages({
  searchQuery,
  user,
  asOnDate = null,
  topK = 8,
}) {
  const rbac = buildAccessControlFilter(user, asOnDate, 1);
  const clauseQueries = extractClauseQueries(searchQuery);
  const keywords = extractSearchKeywords(searchQuery);
  const tableFocus = isTableFocusedQuery(searchQuery);

  let queryEmbeddingStr = null;
  if (hasValidGeminiKey()) {
    try {
      const vec = await embedText(searchQuery);
      queryEmbeddingStr = toPgVector(vec);
    } catch (err) {
      console.warn('[retriever] Query embedding failed, falling back to lexical search:', err.message);
    }
  }

  const candidateMap = new Map();
  const upsertCandidate = (row, boost, reason) => {
    const existing = candidateMap.get(row.id);
    if (!existing) {
      candidateMap.set(row.id, {
        ...row,
        score: boost,
        match_reason: reason,
      });
    } else {
      existing.score += boost;
      if (reason === 'exact_clause' || reason === 'table') {
        existing.match_reason = reason;
      }
    }
  };

  // 1. Variant A: Exact clause lookup (guaranteed recall even if vector ranks it low)
  if (clauseQueries.length > 0) {
    let idx = rbac.nextParamIdx;
    const clauseParams = [...rbac.params, clauseQueries];
    const clauseRegex = clauseQueries
      .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    clauseParams.push(`(^|[^0-9A-Za-z])(${clauseRegex})([^0-9A-Za-z]|$)`);

    const exactSql = `
      SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
             d.issue_date::text, d.effective_date::text, d.package_scope,
             d.amends_doc_code, d.amends_clause
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE ${rbac.whereSql}
        AND (
          c.clause_ref = ANY($${idx}::text[])
          OR d.amends_clause = ANY($${idx}::text[])
          OR c.content ~* $${idx + 1}
        )
      ORDER BY d.effective_date DESC, c.page_number ASC
      LIMIT 10
    `;
    const exactRes = await query(exactSql, clauseParams);
    for (const row of exactRes.rows) {
      const isDirectRef = clauseQueries.includes(row.clause_ref);
      const isDirectAmend = clauseQueries.includes(row.amends_clause);
      upsertCandidate(
        row,
        isDirectRef || isDirectAmend ? 2.2 : 1.4,
        'exact_clause'
      );
    }
  }

  // 2. Full-text keyword search (tsvector + phrase/keyword overlap)
  if (keywords.length > 0) {
    const tsTerms = keywords
      .slice(0, 12)
      .map((k) => k.replace(/[^a-z0-9]/gi, ''))
      .filter(Boolean);

    if (tsTerms.length > 0) {
      const orTsQuery = tsTerms.join(' | ');
      const idx = rbac.nextParamIdx;
      const kwSql = `
        SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
               d.issue_date::text, d.effective_date::text, d.package_scope,
               d.amends_doc_code, d.amends_clause,
               ts_rank_cd(c.tsv, to_tsquery('english', $${idx})) AS kw_score
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE ${rbac.whereSql}
          AND c.tsv @@ to_tsquery('english', $${idx})
        ORDER BY kw_score DESC, d.effective_date DESC
        LIMIT 15
      `;
      const kwRes = await query(kwSql, [...rbac.params, orTsQuery]);
      for (const row of kwRes.rows) {
        const kwScore = Number(row.kw_score || 0);
        const tableBoost = tableFocus && row.chunk_type === 'table' ? 0.55 : 0;
        upsertCandidate(
          row,
          Math.min(1.5, kwScore * 1.6) + tableBoost,
          row.chunk_type === 'table' ? 'table' : 'keyword'
        );
      }
    }
  }

  // 3. Vector similarity search (pgvector cosine)
  if (queryEmbeddingStr) {
    const idx = rbac.nextParamIdx;
    const vecSql = `
      SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
             d.issue_date::text, d.effective_date::text, d.package_scope,
             d.amends_doc_code, d.amends_clause,
             1 - (c.embedding <=> $${idx}::vector) AS vec_sim
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE ${rbac.whereSql}
        AND c.embedding IS NOT NULL
      ORDER BY c.embedding <=> $${idx}::vector ASC
      LIMIT 15
    `;
    const vecRes = await query(vecSql, [...rbac.params, queryEmbeddingStr]);
    for (const row of vecRes.rows) {
      const sim = Math.max(0, Number(row.vec_sim || 0));
      const tableBoost = tableFocus && row.chunk_type === 'table' ? 0.3 : 0;
      upsertCandidate(
        row,
        sim + tableBoost,
        candidateMap.has(row.id) ? 'hybrid' : 'hybrid'
      );
    }
  }

  // 4. Variant B fallback: if table-focused query didn't grab tables via tsquery, pull top table chunks matching keywords
  if (tableFocus) {
    const tblSql = `
      SELECT c.*, d.doc_code, d.title AS doc_title, d.doc_type, d.authority_rank,
             d.issue_date::text, d.effective_date::text, d.package_scope,
             d.amends_doc_code, d.amends_clause
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE ${rbac.whereSql}
        AND c.chunk_type = 'table'
      LIMIT 10
    `;
    const tblRes = await query(tblSql, rbac.params);
    for (const row of tblRes.rows) {
      const lower = row.content.toLowerCase();
      const hits = keywords.filter((kw) => lower.includes(kw)).length;
      if (hits > 0) {
        upsertCandidate(row, 0.4 + hits * 0.2, 'table');
      }
    }
  }

  // Compute exact lexical coverage boost so specific road terms rank cleanly
  const results = Array.from(candidateMap.values()).map((c) => {
    const haystack = `${c.doc_code} ${c.doc_title} ${c.clause_ref || ''} ${c.content}`.toLowerCase();
    const matchedKw = keywords.filter((kw) => haystack.includes(kw)).length;
    const coverage = keywords.length > 0 ? matchedKw / keywords.length : 0;
    return {
      ...c,
      lexical_coverage: coverage,
      score: Number((c.score + coverage * 0.65).toFixed(4)),
    };
  });

  results.sort((a, b) => b.score - a.score);
  return {
    chunks: results.slice(0, topK),
    keywords,
    clauseQueries,
  };
}
