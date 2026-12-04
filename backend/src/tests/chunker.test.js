import { describe, it, expect } from 'vitest';
import path from 'path';
import { fileURLToPath } from 'url';
import { chunkExtractedPages, detectClauseRef } from '../services/chunker.js';
import {
  extractBlocksFromLines,
  extractPdfPages,
} from '../services/pdfParser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SAMPLE_PDF_DIR = path.resolve(__dirname, '../../../sample_data/pdfs');

describe('Chunker & PDF Extraction (Requirement 9)', () => {
  it('detects numbered clauses accurately', () => {
    expect(detectClauseRef('Clause 4.12.3 Extension of Time Notice')).toBe('4.12.3');
    expect(detectClauseRef('Clause 13.3 Variation Procedure: ...')).toBe('13.3');
    expect(detectClauseRef('Clause SG-CBR-1: All Subgrade borrow...')).toBe('SG-CBR-1');
    expect(detectClauseRef('Plain sentence without numbering')).toBeNull();
  });

  it('keeps an entire multi-row table together in a single chunk', () => {
    const mockLines = [
      { cells: ['Table 1: Quality Test Frequency'], text: 'Table 1: Quality Test Frequency' },
      { cells: ['Layer', 'Primary Test', 'Frequency', 'Criteria'], text: 'Layer Primary Test Frequency Criteria' },
      { cells: ['Embankment', 'Field Density', '1 per 3000 sqm', '>= 95% MDD'], text: 'Embankment Field Density 1 per 3000 sqm >= 95% MDD' },
      { cells: ['Subgrade', 'CBR & Density', '1 per 2000 sqm', '>= 97% MDD'], text: 'Subgrade CBR & Density 1 per 2000 sqm >= 97% MDD' },
      { cells: ['DBM', 'Marshall & Binder', '1 per 400 MT', 'Binder >= 4.5%'], text: 'DBM Marshall & Binder 1 per 400 MT Binder >= 4.5%' },
    ];

    const blocks = extractBlocksFromLines(mockLines);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe('table');

    const chunks = chunkExtractedPages([
      { pageNumber: 1, ocrUsed: false, blocks },
    ]);

    expect(chunks.length).toBe(1);
    expect(chunks[0].chunk_type).toBe('table');
    expect(chunks[0].page_number).toBe(1);
    expect(chunks[0].table_json.headers).toEqual([
      'Layer',
      'Primary Test',
      'Frequency',
      'Criteria',
    ]);
    expect(chunks[0].table_json.rows.length).toBe(3);
    expect(chunks[0].content).toContain('DBM');
    expect(chunks[0].content).toContain('Embankment');
  });

  it('preserves exact page numbers and keeps real Quality Manual tables intact', async () => {
    const qaPdf = path.join(SAMPLE_PDF_DIR, '03_Quality_Control_Manual.pdf');
    const extracted = await extractPdfPages(qaPdf);
    expect(extracted.pageCount).toBe(2);

    const chunks = chunkExtractedPages(extracted.pages, {
      doc_type: 'quality_manual',
    });

    const tableChunks = chunks.filter((c) => c.chunk_type === 'table');
    expect(tableChunks.length).toBeGreaterThanOrEqual(2);
    expect(tableChunks.some((c) => c.page_number === 1 && c.content.includes('DBM'))).toBe(true);
    expect(tableChunks.some((c) => c.page_number === 2 && c.content.includes('Target IRI'))).toBe(true);
  });

  it('runs OCR on image-only scanned PDF pages with zero text layer', async () => {
    const scanPdf = path.join(SAMPLE_PDF_DIR, '18_Scanned_Site_Order_01_Culvert.pdf');
    const extracted = await extractPdfPages(scanPdf);

    expect(extracted.pageCount).toBe(1);
    expect(extracted.pages[0].ocrUsed).toBe(true);
    const fullText = extracted.pages[0].blocks.map((b) => b.text).join('\n');
    expect(fullText).toMatch(/Culvert|M30|360/i);
  }, 30000);
});
