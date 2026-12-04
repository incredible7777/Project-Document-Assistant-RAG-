/**
 * Extracts a canonical clause reference (e.g. "4.12.3", "13.3", "406.3", "SG-CBR-1")
 * from a paragraph or heading if present.
 */
export function detectClauseRef(text) {
  if (!text) return null;

  const patterns = [
    /\bClause\s+([A-Z0-9]+(?:[.\-][A-Z0-9]+)*)/i,
    /\bSection\s+([A-Z0-9]+(?:[.\-][A-Z0-9]+)*)/i,
    /\bItem\s+(\d+(?:\.\d+)*)/i,
    /^(\d+\.\d+(?:\.\d+)?)\b/m,
  ];

  for (const re of patterns) {
    const match = text.match(re);
    if (match && match[1]) {
      return match[1].replace(/[.:]+$/, '');
    }
  }
  return null;
}

function splitLongText(text, maxChars = 1200, overlap = 180) {
  if (text.length <= maxChars) return [text];
  const paragraphs = text.split(/\n{2,}/);
  const parts = [];
  let current = '';

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) {
        parts.push(current);
        const tail = current.slice(-overlap);
        current = tail ? `${tail}\n${para}` : para;
      } else {
        // Single very long paragraph: split by sentence/length
        let idx = 0;
        while (idx < para.length) {
          parts.push(para.slice(idx, idx + maxChars));
          idx += maxChars - overlap;
        }
        current = '';
      }
    }
  }

  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

/**
 * Converts extracted pages into structured chunks.
 * Guarantees:
 * 1. Every table stays in ONE chunk (chunk_type = 'table', table_json preserved).
 * 2. OCR pages are tagged chunk_type = 'ocr', ocr_used = true.
 * 3. Clause-bearing paragraphs keep their clause_ref for exact Variant A lookup.
 * 4. Every chunk preserves exact page_number.
 */
export function chunkExtractedPages(pages, docMeta = {}) {
  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    let activeHeading = null;

    for (const block of page.blocks) {
      if (block.type === 'table') {
        chunks.push({
          chunk_index: chunkIndex++,
          page_number: page.pageNumber,
          chunk_type: 'table',
          clause_ref: detectClauseRef(block.text),
          section_title: block.tableJson?.caption || activeHeading,
          content: block.text,
          table_json: block.tableJson || null,
          ocr_used: Boolean(page.ocrUsed),
        });
        continue;
      }

      if (block.type === 'ocr') {
        const ocrParts = splitLongText(block.text, 1400, 150);
        for (const part of ocrParts) {
          chunks.push({
            chunk_index: chunkIndex++,
            page_number: page.pageNumber,
            chunk_type: 'ocr',
            clause_ref: detectClauseRef(part) || docMeta.amends_clause || null,
            section_title: activeHeading || 'Scanned Document (OCR)',
            content: part,
            table_json: null,
            ocr_used: true,
          });
        }
        continue;
      }

      // Prose block: split by paragraph/clause boundaries so distinct clauses get exact chunks
      const lines = block.text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      let currentGroup = [];
      let currentClause = null;

      const flushGroup = () => {
        if (currentGroup.length === 0) return;
        const combined = currentGroup.join('\n');
        const clauseRef =
          currentClause ||
          detectClauseRef(combined) ||
          (docMeta.doc_type === 'circular' ? docMeta.amends_clause : null);
        const parts = splitLongText(combined, 1100, 150);
        for (const part of parts) {
          chunks.push({
            chunk_index: chunkIndex++,
            page_number: page.pageNumber,
            chunk_type: clauseRef ? 'clause' : 'prose',
            clause_ref: clauseRef,
            section_title: activeHeading,
            content: part,
            table_json: null,
            ocr_used: false,
          });
        }
        currentGroup = [];
        currentClause = null;
      };

      for (const line of lines) {
        const isHeading =
          /^(Section|Clause\s+\d+\.\d+\s+[A-Z]|Table\s+\d+|Official Circular|Minutes|Subject:|Project:)/i.test(
            line
          ) && line.length < 110;
        const lineClause = detectClauseRef(line);

        if (lineClause && currentGroup.length > 0 && currentClause !== lineClause) {
          flushGroup();
        }

        if (isHeading && !lineClause && currentGroup.length === 0) {
          activeHeading = line;
        }

        if (lineClause && !currentClause) {
          currentClause = lineClause;
        }
        currentGroup.push(line);
      }

      flushGroup();
    }
  }

  return chunks;
}
