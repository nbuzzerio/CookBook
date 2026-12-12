import { describe, expect, it } from 'vitest';
import { emptyTrip, tripRows, type ManualItem } from '../../domain/trip';
import { draftConflict, fieldsFor, makeDraft, reviewDraft } from './adjustmentDraft';

const flour: ManualItem = { id: crypto.randomUUID(), name: 'Flour', quantity: 1, unit: 'lb' };
const row = tripRows({ ...emptyTrip(), manual: [flour] })[0];

describe('in-progress grocery adjustments', () => {
  it('retains typed text while accepting an independent department move and unrelated checks', () => {
    const draft = makeDraft(row, { available: '0.50', buy: '2' })!;
    const moved = { ...row, department: 'Bakery' as const };
    expect(draftConflict(structuredClone(row), draft)).toBeUndefined();
    expect(draftConflict(moved, draft)).toBeUndefined();
    expect(fieldsFor(moved, draft)).toEqual({ available: '0.50', buy: '2', covered: false, department: 'Bakery' });
    expect(makeDraft(moved, fieldsFor(moved))).toBeUndefined();
  });

  it('preserves an incoming purchase target when only the department was edited', () => {
    const draft = makeDraft(row, { department: 'Bakery' })!;
    const updated = { ...row, mark: { ...row.mark, buy: 5 } };
    expect(draftConflict(updated, draft)).toBeUndefined();
    expect(fieldsFor(updated, draft)).toMatchObject({ buy: '5', department: 'Bakery' });
    expect(draftConflict({ ...updated, department: 'Produce' }, draft)?.reason).toContain('department');
  });

  it('requires review for changed demand, completed work or overlapping pantry edits', () => {
    const draft = makeDraft(row, { available: '0.25' })!;
    for (const changed of [
      { ...row, quantity: 4 },
      { ...row, mark: { ...row.mark, purchased: true } },
      { ...row, mark: { ...row.mark, buy: 2 } },
      { ...row, mark: { ...row.mark, covered: true } },
    ]) {
      expect(draftConflict(changed, draft)?.canReuse).toBe(true);
      const reviewed = reviewDraft(changed, draft)!;
      expect(draftConflict(changed, reviewed)).toBeUndefined();
      expect(fieldsFor(changed, reviewed)).toMatchObject({ available: '0.25', covered: false });
    }
  });

  it('never offers to reuse values under new units or on a replacement with the same grocery key', () => {
    const draft = makeDraft(row, { buy: '2' })!;
    for (const replacement of [
      { ...flour, id: crypto.randomUUID() },
      { ...flour, quantity: 16, unit: 'oz' },
    ]) {
      const next = tripRows({ ...emptyTrip(), manual: [replacement] })[0];
      expect(next.key).toBe(row.key);
      expect(draftConflict(next, draft)?.canReuse).toBe(false);
    }
  });
});
