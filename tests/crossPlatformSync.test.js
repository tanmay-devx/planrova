import { describe, it, expect } from 'vitest';
import {
  CANONICAL_SYNC_KEYS,
  harmonizeProject,
  harmonizeMilestone,
  mergeById,
  mergeWellbeingCheckIn,
  deriveLegacyExpenses
} from '../shared/domain/migrations/cross-platform-keys.js';
import { formatCurrency, formatMinorCurrency } from '../shared/domain/finance/currency.js';
import { escapeHtml, sanitizeUrl } from '../src/utils/escapeHtml.js';

describe('Cross-Platform Sync Key Harmonization & Helpers', () => {
  it('exposes canonical keys matching web and mobile storage modules', () => {
    expect(CANONICAL_SYNC_KEYS.PROJECTS).toBe('planrova_projects');
    expect(CANONICAL_SYNC_KEYS.MILESTONES).toBe('planrova_project_milestones');
    expect(CANONICAL_SYNC_KEYS.ACADEMIC_FLASHCARDS).toBe('academic_flashcards');
    expect(CANONICAL_SYNC_KEYS.WELLBEING_CHECK_INS).toBe('wellbeing_check_ins');
  });

  it('harmonizes project records across web (name) and mobile (title)', () => {
    const webProj = harmonizeProject({ id: 'p1', name: 'Thesis', due_date: '2026-12-31' });
    expect(webProj.name).toBe('Thesis');
    expect(webProj.title).toBe('Thesis');
    expect(webProj.targetDate).toBe('2026-12-31');

    const mobileProj = harmonizeProject({ id: 'p2', title: 'App Launch', targetDate: '2027-01-15' });
    expect(mobileProj.name).toBe('App Launch');
    expect(mobileProj.title).toBe('App Launch');
    expect(mobileProj.due_date).toBe('2027-01-15');
  });

  it('harmonizes milestones and merges legacy lists without duplicates', () => {
    const ms = harmonizeMilestone({ id: 'm1', project_id: 'p1', title: 'Draft' });
    expect(ms.projectId).toBe('p1');
    expect(ms.project_id).toBe('p1');

    const merged = mergeById(
      [{ id: 'p1', name: 'New', updatedAt: 200 }],
      [{ id: 'p1', title: 'Old', updatedAt: 100 }, { id: 'p2', title: 'Legacy Only' }],
      harmonizeProject
    );
    expect(merged.length).toBe(2);
    expect(merged.find((p) => p.id === 'p1').name).toBe('New');
    expect(merged.find((p) => p.id === 'p2').name).toBe('Legacy Only');
  });

  it('migrates legacy mobile wellbeing_check_in_today object into wellbeing_check_ins array', () => {
    const result = mergeWellbeingCheckIn([], { energyLevel: 4, note: 'Focused' }, '2026-12-27');
    expect(result.length).toBe(1);
    expect(result[0].dateKey).toBe('2026-12-27');
    expect(result[0].energyLevel).toBe(4);
    expect(result[0].personalNote).toBe('Focused');
  });

  it('derives legacy expenses array from canonical finance_transactions', () => {
    const derived = deriveLegacyExpenses([
      { id: 't1', type: 'expense', title: 'Chai', amountMinor: 2500, transactionDate: '2026-12-27' },
      { id: 't2', type: 'income', title: 'Stipend', amountMinor: 500000 },
      { id: 't3', type: 'expense', title: 'Deleted', amountMinor: 1000, deletedAt: '2026-12-27T00:00:00Z' }
    ]);
    expect(derived.length).toBe(1);
    expect(derived[0].amount).toBe(25);
    expect(derived[0].desc).toBe('Chai');
  });
});

describe('Currency Formatting & HTML Escaping Utilities', () => {
  it('formats INR and USD currency safely with Intl.NumberFormat', () => {
    expect(formatCurrency(1250, { currency: 'INR', locale: 'en-IN' })).toContain('1,250');
    expect(formatMinorCurrency(2550, { currency: 'USD', locale: 'en-US' })).toBe('$25.50');
    expect(formatCurrency(NaN, { currency: 'INR' })).toContain('0');
  });

  it('escapes HTML and blocks unsafe URLs', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).not.toContain('<img');
    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('https://planrova.app/avatar.png')).toBe('https://planrova.app/avatar.png');
  });
});
