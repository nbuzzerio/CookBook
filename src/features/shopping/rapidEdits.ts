import { useRef } from 'react';
import { tripRows, type RowMark, type Trip, type TripRow } from '../../domain/trip';
import { holdReload } from '../../pwa/reload-guard';
import { afterSave } from '../../sync/engine';
import { activeTrip, editTrip, type Cookbook } from '../../sync/model';
import { same } from '../../sync/protocol';
import { assertLibrary, change } from '../../sync/store';

export function withMark(trip: Trip, row: TripRow, changes: Partial<RowMark>): Trip {
  const updated = { ...row.mark, ...changes };
  let manual = trip.manual;
  const source = row.contributions.length === 1 && row.contributions[0].manualId;
  if (source && changes.department) {
    // Keep a standalone grocery's selection in sync with its editor.
    manual = manual.map(m => m.id === source ? { ...m, department: changes.department } : m);
    delete updated.department;
  }
  // Omit cleared fields so local copies and JSON round trips compare equally.
  const clean = Object.fromEntries(Object.entries(updated).filter(([, value]) => value !== undefined && value !== false));
  const marks = trip.marks.filter(m => m.key !== row.key);
  if (Object.keys(clean).length > 1) marks.push({ ...clean, key: row.key });
  return { ...trip, manual, marks };
}

type Edit =
  | { kind: 'check'; id: string }
  | { kind: 'manual'; id: string; delta: number }
  | { kind: 'servings'; id: string; delta: number; value?: number };

// A quantity change can invalidate pantry adjustments or purchases on any
// row that uses this source. Protect those rows as well as the source itself.
function target(trip: Trip, edit: Edit) {
  const { kind, id } = edit;
  const rows = tripRows(trip);
  if (kind === 'check') return rows.find(row => row.key === id);
  const source = kind === 'manual' ? trip.manual.find(m => m.id === id) : trip.selections.find(r => r.recipeId === id);
  return [source, rows.filter(row => row.contributions.some(c => (kind === 'manual' ? c.manualId : c.recipeId) === id))];
}

export function applyRapidEdit(s: Cookbook, displayed: Cookbook, expected: Trip, edit: Edit) {
  assertLibrary(s, displayed);
  const trip = activeTrip(s);
  const { kind, id } = edit;
  if (s.usingShared !== displayed.usingShared || trip.tripId !== activeTrip(displayed).tripId ||
      trip.tripId !== expected.tripId || (!same(trip, expected) && !same(target(trip, edit), target(expected, edit)))) {
    throw new Error('This grocery or trip changed on another screen. Review the current list and try again.');
  }
  if (kind === 'check') {
    const row = tripRows(trip).find(r => r.key === id);
    if (!row || row.atHome) throw new Error('This grocery changed. Review the current list.');
    editTrip(s, trip, withMark(trip, row, { purchased: !row.mark.purchased, hidden: false, review: false }));
  } else if (kind === 'manual') {
    const item = trip.manual.find(m => m.id === id);
    if (item?.quantity === undefined) throw new Error('This grocery changed. Review the current list.');
    const quantity = item.quantity + edit.delta;
    if (quantity > 0 && quantity <= 1e6) {
      editTrip(s, trip, { ...trip, manual: trip.manual.map(m => m === item ? { ...m, quantity } : m) });
    }
  } else {
    const selected = trip.selections.find(r => r.recipeId === id);
    if (!selected || !same(s.recipes.find(r => r.id === id), displayed.recipes.find(r => r.id === id))) {
      throw new Error('This recipe changed. Review the current list.');
    }
    const servings = Math.min(100, Math.max(1, edit.value ?? selected.servings + edit.delta));
    editTrip(s, trip, { ...trip, selections: trip.selections.map(r => r === selected ? { ...r, servings } : r) });
  }
  return activeTrip(s);
}

type PendingEdit = { edit: Edit; expected: Trip; failed?: unknown };

export function useRapidEdits(cookbook: Cookbook) {
  const queue = useRef(new Set<PendingEdit>());
  const tail = useRef(Promise.resolve());

  return function submit(edit: Edit) {
    const pending = queue.current;
    const job: PendingEdit = { edit, expected: activeTrip(cookbook) };
    const sameControl = (other: PendingEdit) => other.expected.tripId === job.expected.tripId &&
      other.edit.kind === edit.kind && other.edit.id === edit.id;
    pending.add(job);
    const release = holdReload();

    async function commit() {
      if (job.failed) throw job.failed;
      let before = job.expected;
      let saved = job.expected;
      await change(s => {
        before = activeTrip(s);
        saved = applyRapidEdit(s, cookbook, job.expected, edit);
      });
      // Only advance expectations after commit. Two portion controls can
      // affect the same ingredient, so carry forward our own quantity changes
      // when the prior snapshot matches. Never carry a stale check to a new
      // purchase amount, or adopt an unseen peer edit as an expected value.
      const baseline = same(job.expected, before) ? job.expected : before;
      for (const next of pending) {
        if (next === job) continue;
        if (sameControl(next) || (edit.kind !== 'check' && next.edit.kind !== 'check' && same(next.expected, baseline))) {
          next.expected = saved;
        }
      }
      if (cookbook.usingShared) afterSave();
      return saved;
    }

    // Preserve tap order (including Undo) and keep independent edits moving
    // after an abort. Repeats of a failed edit must be reviewed together.
    const task = tail.current.then(commit).finally(() => {
      pending.delete(job);
      release();
    });
    tail.current = task.then(() => {}, error => {
      for (const next of pending) if (sameControl(next)) next.failed = error;
    });
    return task;
  };
}
