import { estimateCostUsd, hasValidGeminiKey } from '../config.js';
import { query } from '../db.js';
import { rewriteQueryForRetrieval, streamGroundedAnswer } from './gemini.js';
import { isTableFocusedQuery, retrievePassages } from './retriever.js';
import {
  detectSameRankDisagreements,
  enrichWithAmendments,
} from './amendments.js';

/**
 * Verifies citation markers [C1], [C2], ... emitted by the model against ONLY
 * the actually retrieved chunks. Any fabricated or out-of-range marker is stripped,
 * guaranteeing citations never come from unretrieved/hallucinated text.
 */
export function verifyAndMapCitations(rawAnswer, retrievedChunks) {
  const chunkByMarker = new Map();
  retrievedChunks.forEach((chunk, index) => {
    chunkByMarker.set(`C${index + 1}`, chunk);
  });

  const usedCitations = [];
  const seenChunkIds = new Set();

  // Replace [C1] / [C1, C2] with clickable canonical [DOC_CODE, p.X] tags, stripping invalid markers
  const normalizedAnswer = rawAnswer.replace(/\[([^\]]+)\]/g, (full, inner) => {
    const tokens = inner.split(/[,;\s]+/).filter(Boolean);
    const validMarkers = tokens.filter((t) => /^C\d+$/i.test(t));
    if (validMarkers.length === 0) {
      return full;
    }

    const mappedLabels = [];
    for (const rawMarker of validMarkers) {
      const marker = rawMarker.toUpperCase();
      const chunk = chunkByMarker.get(marker);
      if (!chunk) continue; // Drop hallucinated marker!

      mappedLabels.push(`[${chunk.doc_code}, p.${chunk.page_number}]`);
      if (!seenChunkIds.has(chunk.id)) {
        seenChunkIds.add(chunk.id);
        usedCitations.push({
          marker,
          chunk_id: chunk.id,
          document_id: chunk.document_id,
          doc_code: chunk.doc_code,
          doc_title: chunk.doc_title,
          page_number: chunk.page_number,
          clause_ref: chunk.clause_ref || null,
          snippet: chunk.content.slice(0, 260),
          highlight_terms: extractHighlightPhrases(chunk.content),
        });
      }
    }

    return mappedLabels.length > 0 ? mappedLabels.join(' ') : '';
  });

  return {
    formattedAnswer: normalizedAnswer.replace(/ {2,}/g, ' ').trim(),
    citations: usedCitations,
  };
}

export function extractHighlightPhrases(content) {
  const cleaned = (content || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);
  if (sentences.length > 0) {
    return sentences.slice(0, 3).map((s) => s.slice(0, 90));
  }
  return cleaned ? [cleaned.slice(0, 90)] : [];
}

/**
 * Determines whether retrieved chunks actually contain relevant evidence.
 */
export function hasSufficientEvidence(chunks, keywords, clauseQueries) {
  if (!chunks || chunks.length === 0) return false;
  const top = chunks[0];

  // If the user asked for a specific clause number, verify that clause appears in top chunks
  if (clauseQueries.length > 0) {
    const hasExactClause = chunks.some(
      (c) =>
        clauseQueries.includes(c.clause_ref) ||
        clauseQueries.some((q) => c.content.includes(q))
    );
    if (hasExactClause) return true;
  }

  // Require either strong lexical coverage OR high hybrid score
  if ((top.lexical_coverage || 0) >= 0.34) return true;
  if (top.score >= 0.72 && (top.lexical_coverage || 0) >= 0.15) return true;
  if (keywords.length === 0 && top.score >= 0.5) return true;
  return false;
}

function formatTableMatches(chunks, keywords) {
  const matchedTables = [];
  for (const c of chunks) {
    if (c.chunk_type !== 'table' || !c.table_json) continue;
    const { headers = [], rows = [], caption } = c.table_json;
    const matchingRows = rows.filter((row) => {
      const rowText = row.join(' ').toLowerCase();
      return keywords.some((kw) => rowText.includes(kw));
    });
    matchedTables.push({
      doc_code: c.doc_code,
      page_number: c.page_number,
      caption: caption || c.section_title || 'Table',
      headers,
      rows: matchingRows.length > 0 ? matchingRows : rows,
    });
  }
  return matchedTables;
}

function buildSystemPrompt({
  language,
  asOnDate,
  amendmentsApplied,
  disagreements,
  exactClauseRequested,
  tableFocus,
}) {
  const rules = [
    'You are the Rodic Project Document Assistant for a highway construction project.',
    'STRICT GROUNDING RULES:',
    '1. Answer ONLY using the provided numbered context passages [C1], [C2], etc. NEVER use outside knowledge.',
    '2. Cite EVERY factual claim inline using its exact passage tag like [C1] or [C2]. Never invent document names or page numbers.',
    '3. If the provided passages do NOT contain enough information to answer the question, respond ONLY with: NOT_FOUND_IN_DOCUMENTS: followed by a brief 1-sentence note explaining what is missing.',
  ];

  if (exactClauseRequested) {
    rules.push(
      '4. EXACT CLAUSE MODE (Variant A): The user asked about a specific clause number. Quote the exact clause text word-for-word from the passage before summarizing, and cite [C#].'
    );
  }

  if (tableFocus) {
    rules.push(
      '5. TABLE MODE (Variant B): Answer from the exact matching row and column of the table, and reproduce the relevant Markdown table row(s) cleanly with headers.'
    );
  }

  if (amendmentsApplied.length > 0) {
    rules.push(
      '6. LATEST RULE WINS: An official circular amends an earlier clause. You MUST apply the latest amended rule as the governing requirement, explicitly state what changed compared to the original clause, and cite BOTH the original clause [C#] and the amending circular [C#].'
    );
  }

  if (disagreements.length > 0) {
    rules.push(
      '7. SAME-RANK DISAGREEMENT (Variant D): Two documents of the same authority rank disagree and neither amends the other. Present BOTH rules side-by-side with their document codes, issue/effective dates, and citations [C#], and explicitly state that you do NOT choose between them.'
    );
  }

  if (asOnDate) {
    rules.push(
      `8. HISTORICAL DATE MODE (Variant C): Only rules in force as on ${asOnDate} are provided. Answer strictly as of ${asOnDate}.`
    );
  }

  if (language === 'hi') {
    rules.push(
      '9. LANGUAGE: Respond in clear, professional Hindi (Devanagari script), while keeping exact technical codes (WMM, DBM, BC, M30, clause numbers) and citation tags [C1], [C2] unchanged.'
    );
  }

  return rules.join('\n');
}

export async function runRagPipeline({
  conversationId,
  question,
  user,
  asOnDate = null,
  preferredLanguage = 'auto',
  onToken,
}) {
  const startTime = Date.now();

  // Load recent conversation history for follow-up questions ("and for DBM?")
  const histRes = await query(
    `SELECT role, content FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC
     LIMIT 6`,
    [conversationId]
  );
  const history = histRes.rows.reverse();

  const rewritten = await rewriteQueryForRetrieval(question, history);
  const language =
    preferredLanguage === 'hi' || rewritten.language === 'hi' ? 'hi' : 'en';

  const { chunks: initialChunks, keywords, clauseQueries } =
    await retrievePassages({
      searchQuery: rewritten.searchQuery,
      user,
      asOnDate,
      topK: 8,
    });

  const { chunks, amendmentsApplied } = await enrichWithAmendments({
    chunks: initialChunks,
    user,
    asOnDate,
  });

  const disagreements = detectSameRankDisagreements(chunks);
  const tableFocus = isTableFocusedQuery(rewritten.searchQuery);
  const matchedTables = tableFocus ? formatTableMatches(chunks, keywords) : [];

  const toPassagePreview = (c) => ({
    chunk_id: c.id,
    document_id: c.document_id,
    doc_code: c.doc_code,
    doc_title: c.doc_title,
    page_number: c.page_number,
    clause_ref: c.clause_ref,
    score: c.score,
    snippet: c.content.slice(0, 260),
  });

  // Requirement 4: No Guessing fallback
  if (!hasSufficientEvidence(chunks, keywords, clauseQueries)) {
    const closestPassages = chunks.slice(0, 3).map(toPassagePreview);
    const notFoundMsg =
      language === 'hi'
        ? 'यह जानकारी आपके लिए उपलब्ध परियोजना दस्तावेज़ों में नहीं मिली। नीचे निकटतम उपलब्ध अंश दिए गए हैं।'
        : 'I could not find an answer to this question in the project documents available to you.';

    if (onToken) onToken(notFoundMsg);

    const latencyMs = Date.now() - startTime;
    return {
      answer: notFoundMsg,
      notFound: true,
      citations: [],
      closestPassages,
      amendmentsApplied: [],
      disagreements: [],
      matchedTables: [],
      language,
      latencyMs,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
      retrievedChunks: chunks,
    };
  }

  if (!hasValidGeminiKey()) {
    throw new Error(
      'GEMINI_API_KEY is missing. Add your Gemini API key in .env to generate answers.'
    );
  }

  // Build context block with explicit [C1], [C2] markers
  const contextText = chunks
    .map((c, idx) => {
      const marker = `C${idx + 1}`;
      const flags = [
        `Doc: ${c.doc_code} (${c.doc_title})`,
        `Type: ${c.doc_type}`,
        `Page: ${c.page_number}`,
        `IssueDate: ${c.issue_date}`,
        `EffectiveDate: ${c.effective_date}`,
        c.clause_ref ? `Clause: ${c.clause_ref}` : null,
        c.amends_doc_code
          ? `AMENDS: ${c.amends_doc_code} Clause ${c.amends_clause}`
          : null,
        c.superseded ? 'STATUS: SUPERSEDED BY LATER CIRCULAR' : null,
        c.ocr_used ? 'Source: OCR Scanned Page' : null,
      ]
        .filter(Boolean)
        .join(' | ');
      return `[${marker}] (${flags})\n${c.content}`;
    })
    .join('\n\n---\n\n');

  const systemInstruction = buildSystemPrompt({
    language,
    asOnDate,
    amendmentsApplied,
    disagreements,
    exactClauseRequested: clauseQueries.length > 0,
    tableFocus,
  });

  const historyText = history
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const userPrompt = [
    historyText ? `Recent conversation:\n${historyText}\n` : '',
    `Retrieved Project Passages:\n${contextText}\n`,
    `Current Question: ${question}`,
    rewritten.searchQuery !== question
      ? `(Resolved search intent: ${rewritten.searchQuery})`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const streamResult = await streamGroundedAnswer({
    systemInstruction,
    contents: userPrompt,
    onDelta: onToken,
  });

  const latencyMs = Date.now() - startTime;
  const costUsd = estimateCostUsd(
    streamResult.promptTokens,
    streamResult.completionTokens
  );

  // Check if Gemini itself indicated no answer in passages
  if (streamResult.text.trim().startsWith('NOT_FOUND_IN_DOCUMENTS:')) {
    const cleanReason = streamResult.text
      .replace(/^NOT_FOUND_IN_DOCUMENTS:\s*/i, '')
      .trim();
    const closestPassages = chunks.slice(0, 3).map(toPassagePreview);
    return {
      answer: `I could not find an answer to this question in the project documents available to you. ${cleanReason}`,
      notFound: true,
      citations: [],
      closestPassages,
      amendmentsApplied: [],
      disagreements: [],
      matchedTables: [],
      language,
      latencyMs,
      promptTokens: streamResult.promptTokens,
      completionTokens: streamResult.completionTokens,
      estimatedCostUsd: costUsd,
      retrievedChunks: chunks,
    };
  }

  const { formattedAnswer, citations } = verifyAndMapCitations(
    streamResult.text,
    chunks
  );

  return {
    answer: formattedAnswer,
    notFound: false,
    citations,
    closestPassages: [],
    amendmentsApplied,
    disagreements,
    matchedTables,
    language,
    latencyMs,
    promptTokens: streamResult.promptTokens,
    completionTokens: streamResult.completionTokens,
    estimatedCostUsd: costUsd,
    retrievedChunks: chunks,
  };
}
