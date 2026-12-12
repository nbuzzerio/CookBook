import { requirement, type Department, type TripRow } from '../../domain/trip';
import { sourceKey } from '../../domain/groceries';

export type AdjustmentFields = {
  available: string;
  buy: string;
  covered: boolean;
  department: Department;
};

// Only edited fields belong to the draft. A household correction to an
// untouched field should survive the eventual save, including a department
// change that moves this row into a different part of the list.
export type AdjustmentDraft = { original: TripRow; edits: Partial<AdjustmentFields> };

export function fieldsFor(row: TripRow, draft?: AdjustmentDraft): AdjustmentFields {
  return {
    available: row.mark.available?.toString() ?? '',
    buy: row.mark.buy?.toString() ?? '',
    covered: !!row.mark.covered,
    department: row.department,
    ...draft?.edits,
  };
}

export function makeDraft(row: TripRow, changes: Partial<AdjustmentFields>): AdjustmentDraft | undefined {
  const current = fieldsFor(row);
  const edits = { ...changes };
  for (const field of Object.keys(edits) as (keyof AdjustmentFields)[]) {
    if (edits[field] === current[field]) delete edits[field];
  }
  return Object.keys(edits).length ? { original: row, edits } : undefined;
}

/** Invoked solely after the shopper has compared the changed row and chosen to edit again. */
export function reviewDraft(row: TripRow, draft: AdjustmentDraft) {
  const edits = { ...draft.edits };
  // A concurrent "enough at home" would hide the very amounts being reviewed.
  if (edits.covered === undefined && ('available' in edits || 'buy' in edits)) edits.covered = false;
  return makeDraft(row, edits);
}

export function draftConflict(row: TripRow, { original, edits }: AdjustmentDraft) {
  const sources = new Set(original.contributions.map(sourceKey));
  if (!row.contributions.some(c => sources.has(sourceKey(c)))) {
    return { reason: 'The original grocery was replaced.', canReuse: false };
  }
  if (original.unit !== row.unit || (original.quantity === undefined) !== (row.quantity === undefined)) {
    return { reason: 'The measurement changed. Enter any amounts in the new units.', canReuse: false };
  }
  if (requirement(original) !== requirement(row)) return { reason: 'The required amount changed.', canReuse: true };
  if (!!original.mark.purchased !== !!row.mark.purchased || !!original.mark.hidden !== !!row.mark.hidden) {
    return { reason: row.mark.purchased ? 'This grocery was purchased. Changing its target can reopen it.' : 'This grocery was unchecked.', canReuse: true };
  }
  const before = fieldsFor(original), current = fieldsFor(row);
  if (edits.department && before.department !== current.department && edits.department !== current.department) {
    return { reason: 'The department changed.', canReuse: true };
  }
  // Availability, coverage and a purchase override all determine one target.
  const amounts = ['available', 'covered', 'buy'] as const;
  if (amounts.some(field => field in edits) &&
      amounts.some(field => before[field] !== current[field] && edits[field] !== current[field])) {
    return { reason: 'The pantry or purchase amount changed.', canReuse: true };
  }
}
