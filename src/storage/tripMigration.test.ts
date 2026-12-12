import { describe, expect, it } from 'vitest';
import { sampleRecipes } from '../data';
import { parseBackup, serializeBackup } from '../domain/backup';
import { emptyTrip, snapshotSelection, tripRows } from '../domain/trip';
import { readLegacyTrip } from './tripMigration';
import { createFullBackup } from './backup';
import { STORAGE_PREFIX } from './persistence';

const meal = sampleRecipes[0];
const selection = { recipeId: meal.id, servings: 6 };
function entry(name: string, value: unknown): [string, string] {
  return [STORAGE_PREFIX + name, JSON.stringify({ version: 1, value })];
}

describe('shopping migration and portable trip files', () => {
  it('salvages the valid selection independently of malformed envelopes and values', () => {
    for (const raw of ['{invalid', 'null', '{"version":2}', '{"version":1,"value":{"checked":null}}']) {
      const entries = [entry('shopping-plan', [selection, { ...selection, servings: -1 }]),
        [STORAGE_PREFIX + 'shopping-checklist', raw] as [string, string]];
      const before = structuredClone(entries);
      const result = readLegacyTrip(sampleRecipes, entries);
      expect(result.warning).toContain('recovery');
      expect(result.trip.selections).toEqual([snapshotSelection(meal, 6)]);
      expect(entries).toEqual(before);
    }
  });

  function backup() {
    const local = emptyTrip();
    local.selections.push(snapshotSelection(meal, 6));
    local.manual.push({ id: crypto.randomUUID(), name: 'Milk', quantity: 1, unit: 'cup' });
    const milk = tripRows(local).find(row => row.name === 'Milk')!;
    local.marks.push({ key: milk.key, available: 1, buy: 2, purchased: true, hidden: true });
    const trips = {
      local, copies: [emptyTrip()], staples: [{ id: crypto.randomUUID(), name: 'Dill', quantityText: 'small bunch' }],
    };
    return createFullBackup({ recipes: [], favorites: [], theme: 'system', shoppingPlan: [],
      shoppingNotes: {}, servings: {}, trips }, {
      length: 0, key: () => null, setItem() {}, removeItem() {},
      getItem: key => key.endsWith('shopping-checklist') ? 'unreadable legacy copy' : null,
    });
  }

  it('keeps checked purchases, pinned missing recipes, private staples and separate copies in v2', () => {
    const saved = backup();
    expect(saved.version).toBe(2);
    const state = parseBackup(serializeBackup(saved)).state;
    expect(state.trips).toEqual(saved.state.trips);
    expect(state.trips!.local.selections[0].recipeId).toBe(meal.id);
    expect(state.trips!.local.marks[0].hidden).toBe(true);
    expect(state.shoppingChecklist).toEqual({ checked: [], hidden: [] });
  });

  it('rejects attempted sharing flags, bad or duplicate sources and stale adjustments in any copy', () => {
    const saved = backup();
    const trips = saved.state.trips!;
    const { local, staples } = trips;
    for (const bad of [
      { ...trips, usingShared: true },
      { ...trips, staples: [...staples, ...staples] },
      { ...trips, local: { ...local, manual: [...local.manual, ...local.manual] } },
      { ...trips, local: { ...local, marks: [{ key: 'obsolete', buy: 1 }] } },
      { ...trips, local: { ...local, marks: [{ key: local.marks[0].key, covered: true, buy: 3 }] } },
      { ...trips, copies: [{ ...local, marks: [{ ...local.marks[0], available: -1 }] }] },
    ]) expect(() => parseBackup(JSON.stringify({ ...saved, state: { ...saved.state, trips: bad } }))).toThrow(/trips/);
  });
});
