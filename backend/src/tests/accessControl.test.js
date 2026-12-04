import { describe, it, expect } from 'vitest';
import { buildAccessControlFilter } from '../services/retriever.js';

describe('Pre-LLM Access Control Filter (Requirement 6 & Variant C)', () => {
  it('restricts an engineer strictly to "all" plus their assigned packages in SQL', () => {
    const filter = buildAccessControlFilter(
      { role: 'engineer', assigned_packages: ['PKG-1'] },
      null,
      1
    );

    expect(filter.whereSql).toContain('d.is_active = TRUE');
    expect(filter.whereSql).toContain("d.status = 'ready'");
    expect(filter.whereSql).toContain("d.package_scope = 'all'");
    expect(filter.whereSql).toContain('d.package_scope = ANY($1::text[])');
    expect(filter.params).toEqual([['PKG-1']]);
    expect(filter.nextParamIdx).toBe(2);
  });

  it('allows head_office and admin to see all packages without package filter', () => {
    const hoFilter = buildAccessControlFilter(
      { role: 'head_office', assigned_packages: [] },
      null,
      1
    );
    const adminFilter = buildAccessControlFilter(
      { role: 'admin', assigned_packages: [] },
      null,
      1
    );

    expect(hoFilter.whereSql).not.toContain('package_scope = ANY');
    expect(adminFilter.whereSql).not.toContain('package_scope = ANY');
    expect(hoFilter.params).toEqual([]);
  });

  it('enforces Variant C "as on" effective_date filter inside SQL alongside RBAC', () => {
    const filter = buildAccessControlFilter(
      { role: 'engineer', assigned_packages: ['PKG-2'] },
      '2025-03-01',
      1
    );

    expect(filter.whereSql).toContain('d.package_scope = ANY($1::text[])');
    expect(filter.whereSql).toContain('d.effective_date <= $2::date');
    expect(filter.params).toEqual([['PKG-2'], '2025-03-01']);
    expect(filter.nextParamIdx).toBe(3);
  });
});
