import { describe, it, expect } from 'vitest';
import {
  hasSufficientEvidence,
  verifyAndMapCitations,
} from '../services/rag.js';

describe('Grounded Citations & No-Guessing Guardrails', () => {
  it('maps valid [C#] markers to retrieved documents and strips fabricated citations', () => {
    const retrieved = [
      {
        id: 'chunk-1',
        document_id: 'doc-1',
        doc_code: 'CIR-02',
        doc_title: 'Circular 02',
        page_number: 1,
        clause_ref: '406.3',
        content: 'WMM compaction is increased from 98% to 99% MDD.',
      },
    ];

    const modelOutput =
      'WMM must be compacted to at least 99% MDD [C1]. Fabricated claim [C99].';

    const { formattedAnswer, citations } = verifyAndMapCitations(
      modelOutput,
      retrieved
    );

    expect(formattedAnswer).toContain('[CIR-02, p.1]');
    expect(formattedAnswer).not.toContain('C99');
    expect(citations.length).toBe(1);
    expect(citations[0].chunk_id).toBe('chunk-1');
    expect(citations[0].doc_code).toBe('CIR-02');
    expect(citations[0].page_number).toBe(1);
  });

  it('rejects insufficient evidence for unanswerable queries (Requirement 4)', () => {
    const lowRelevance = [
      {
        id: 'c1',
        clause_ref: '1.1',
        content: 'Employer means National Highways Authority.',
        score: 0.22,
        lexical_coverage: 0.05,
      },
    ];

    expect(
      hasSufficientEvidence(lowRelevance, ['drone', 'mars', 'photogrammetry'], [])
    ).toBe(false);
    expect(hasSufficientEvidence([], ['anything'], [])).toBe(false);
  });

  it('accepts exact clause matches even when only clause number matches (Variant A)', () => {
    const exactChunk = [
      {
        id: 'c-13-3',
        clause_ref: '13.3',
        content: 'Clause 13.3 Variation Procedure: Contractor shall respond...',
        score: 2.2,
        lexical_coverage: 0.25,
      },
    ];

    expect(
      hasSufficientEvidence(exactChunk, ['13.3', 'variation'], ['13.3'])
    ).toBe(true);
  });
});
