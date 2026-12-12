import { requirement, tripRows, tripSchema, type Trip } from '../domain/trip';
import { bytes, same } from './protocol';

// A missing entry represents a deletion. Keep the household order, then append
// independent local additions. The app doesn't support reordering within a list.
function mergeEntries<T>(base: T[], local: T[], remote: T[], key: (entry: T) => string): T[] | null {
  const [original, left, right] = [base, local, remote].map(list => new Map(list.map(entry => [key(entry), entry])));
  const merged: T[] = [];
  for (const id of new Set([...right.keys(), ...left.keys()])) {
    const before = original.get(id);
    const a = left.get(id);
    const b = right.get(id);
    const localChanged = !same(a, before);
    if (localChanged && !same(b, before) && !same(a, b)) return null;
    const value = localChanged ? a : b;
    if (value !== undefined) merged.push(value);
  }
  return merged;
}

/** Compare only the two descendants of the exact version used by the queued put. */
export function mergeTrip(base: Trip, local: Trip, remote: Trip): Trip | null {
  if (base.tripId !== local.tripId || base.tripId !== remote.tripId) return null;
  const selections = mergeEntries(base.selections, local.selections, remote.selections, s => s.recipeId);
  const manual = mergeEntries(base.manual, local.manual, remote.manual, m => m.id);
  const marks = mergeEntries(base.marks, local.marks, remote.marks, m => m.key);
  if (!selections || !manual || !marks) return null;
  const merged = { tripId: base.tripId, selections, manual, marks };
  if (bytes(merged) > 65536 || !tripSchema.safeParse(merged).success) return null;

  // A purchase, adjustment or override can depend on multiple sources. A
  // concurrent quantity change can alter demand without touching the mark.
  const demands = (trip: Trip) => new Map(tripRows(trip).map(row => [row.key, requirement(row)]));
  const final = demands(merged);
  for (const side of [local, remote]) {
    const known = demands(side);
    const sideMarks = new Map(side.marks.map(m => [m.key, m]));
    // Clearing a check can mean "I still need this". Don't silently accept
    // a concurrent removal just because it also dropped the previous mark.
    for (const { key } of base.marks) {
      if (!sideMarks.has(key) && known.get(key) !== final.get(key)) return null;
    }
    for (const mark of marks) {
      if (same(sideMarks.get(mark.key), mark) && known.get(mark.key) !== final.get(mark.key)) return null;
    }
  }
  return merged;
}
