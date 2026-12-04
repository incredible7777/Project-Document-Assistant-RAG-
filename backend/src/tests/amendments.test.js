import { describe, it, expect } from 'vitest';
import {
  detectSameRankDisagreements,
  resolveAmendmentPairs,
} from '../services/amendments.js';

describe('Amendment Resolution & Same-Rank Disagreement (Req 5 & Variant D)', () => {
  it('applies latest circular, marks base clause superseded, and generates amendment notice', () => {
    const baseChunk = {
      id: 'c-base',
      document_id: 'd-gcc',
      doc_code: 'GCC-2025',
      doc_title: 'General Conditions of Contract',
      doc_type: 'contract_conditions',
      authority_rank: 3,
      effective_date: '2025-01-15',
      page_number: 1,
      clause_ref: '4.12.3',
      content: 'Contractor shall submit EOT notice within 28 days.',
      score: 1.5,
    };

    const olderCircular = {
      id: 'c-cir-1',
      document_id: 'd-cir1',
      doc_code: 'CIR-01',
      doc_title: 'Circular 01',
      doc_type: 'circular',
      authority_rank: 3,
      effective_date: '2025-04-01',
      amends_doc_code: 'GCC-2025',
      amends_clause: '4.12.3',
      page_number: 1,
      clause_ref: '4.12.3',
      content: 'EOT notice window reduced to 14 days.',
      score: 2.0,
    };

    const newerCircular = {
      id: 'c-cir-2',
      document_id: 'd-cir9',
      doc_code: 'CIR-09',
      doc_title: 'Circular 09 Corrigendum',
      doc_type: 'circular',
      authority_rank: 3,
      effective_date: '2025-06-01',
      amends_doc_code: 'GCC-2025',
      amends_clause: '4.12.3',
      page_number: 1,
      clause_ref: '4.12.3',
      content: 'EOT notice window revised to 21 days.',
      score: 2.1,
    };

    const res = resolveAmendmentPairs([baseChunk], [olderCircular, newerCircular]);

    const resolvedBase = res.chunks.find((c) => c.id === 'c-base');
    expect(resolvedBase.superseded).toBe(true);
    expect(res.amendmentsApplied.length).toBe(1);
    expect(res.amendmentsApplied[0].amended_by_doc_code).toBe('CIR-09');
    expect(res.amendmentsApplied[0].amended_effective_date).toBe('2025-06-01');
  });

  it('detects same-rank non-amending disagreement (Variant D)', () => {
    const docA = {
      id: 'c1',
      document_id: 'doc-a',
      doc_code: 'FO-SUB-A',
      doc_title: 'Field Order A',
      doc_type: 'field_order',
      authority_rank: 2,
      issue_date: '2025-03-10',
      effective_date: '2025-03-10',
      amends_doc_code: null,
      amends_clause: null,
      page_number: 1,
      clause_ref: 'SG-CBR-1',
      content: 'Subgrade CBR soaking period shall be 4 days (96 hours).',
    };

    const docB = {
      id: 'c2',
      document_id: 'doc-b',
      doc_code: 'FO-SUB-B',
      doc_title: 'Field Order B',
      doc_type: 'field_order',
      authority_rank: 2,
      issue_date: '2025-05-20',
      effective_date: '2025-05-20',
      amends_doc_code: null,
      amends_clause: null,
      page_number: 1,
      clause_ref: 'SG-CBR-1',
      content: 'Subgrade CBR soaking period shall be 7 days (168 hours).',
    };

    const conflicts = detectSameRankDisagreements([docA, docB]);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].doc_a.doc_code).toBe('FO-SUB-A');
    expect(conflicts[0].doc_b.doc_code).toBe('FO-SUB-B');
  });

  it('does NOT flag a conflict when one document explicitly amends the other', () => {
    const docA = {
      id: 'c1',
      document_id: 'doc-a',
      doc_code: 'FO-SUB-A',
      doc_title: 'Field Order A',
      doc_type: 'field_order',
      authority_rank: 2,
      amends_doc_code: null,
      clause_ref: 'SG-CBR-1',
      content: 'Soaking period is 4 days.',
    };
    const docB = {
      id: 'c2',
      document_id: 'doc-b',
      doc_code: 'FO-SUB-B',
      doc_title: 'Field Order B',
      doc_type: 'field_order',
      authority_rank: 2,
      amends_doc_code: 'FO-SUB-A',
      clause_ref: 'SG-CBR-1',
      content: 'Soaking period is amended to 7 days.',
    };

    expect(detectSameRankDisagreements([docA, docB])).toEqual([]);
  });
});
