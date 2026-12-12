import { describe, expect, it, vi } from 'vitest';
import { sampleRecipes } from '../../data';
import { snapshotSelection, tripRows } from '../../domain/trip';
import { activeTrip, fresh, type Cookbook } from '../../sync/model';
import { applyRapidEdit } from './rapidEdits';

vi.mock('../../sync/engine', () => ({ afterSave: vi.fn() }));

function fixture() {
  const displayed = fresh();
  const trip = displayed.localTrip;
  const recipe = sampleRecipes[0];
  trip.selections = [snapshotSelection(recipe, 4)];
  trip.manual = ['Napkins', 'Foil'].map(name => ({ id: crypto.randomUUID(), name, quantity: 3 }));
  const [napkins, foil] = trip.manual.map(m => tripRows(trip).find(row => row.name === m.name)!);
  const state = structuredClone(displayed);
  return { displayed, state, trip, recipe, napkins, foil };
}

describe('preconditions inside a rapid trip save', () => {
  it('adds to a different checked row without changing its purchase or adjustment', () => {
    const { displayed, state, trip, napkins, foil } = fixture();
    const prior = { key: foil.key, purchased: true, buy: 8 };
    state.localTrip.marks.push(prior);
    const saved = applyRapidEdit(state, displayed, trip, { kind: 'check', id: napkins.key });
    expect(saved.marks).toContainEqual(prior);
    expect(saved.marks).toContainEqual({ key: napkins.key, purchased: true });
  });

  it('protects a competing adjustment, a replacement trip, a restore and a different active view', () => {
    const { displayed, trip, napkins } = fixture();
    const changes: ((s: Cookbook) => void)[] = [
      s => { s.localTrip.marks.push({ key: napkins.key, buy: 8 }); },
      s => { s.localTrip.manual[0].quantity = 7; },
      s => { s.localTrip.tripId = crypto.randomUUID(); },
      s => { s.restoreId = crypto.randomUUID(); },
      s => { s.sharedTrip = trip; s.usingShared = true; },
    ];
    for (const change of changes) {
      const current = structuredClone(displayed);
      change(current);
      const before = structuredClone(current);
      expect(() => applyRapidEdit(current, displayed, trip, { kind: 'check', id: napkins.key })).toThrow(/changed/);
      expect(current).toEqual(before);
    }
  });

  it('refuses steps that would erase a new purchase or use a replaced recipe', () => {
    const { displayed, state, trip, recipe, napkins } = fixture();
    const row = tripRows(trip).find(r => r.contributions.some(c => c.recipeId === recipe.id))!;
    state.localTrip.marks.push({ key: row.key, purchased: true }, { key: napkins.key, purchased: true });
    const step = { kind: 'servings' as const, id: recipe.id, delta: 1 };
    expect(() => applyRapidEdit(state, displayed, trip, step)).toThrow(/changed/);
    expect(() => applyRapidEdit(state, displayed, trip, { kind: 'manual', id: trip.manual[0].id, delta: 1 })).toThrow(/changed/);
    state.localTrip.marks = [];
    state.recipes[0].name = 'Replaced';
    expect(() => applyRapidEdit(state, displayed, trip, step)).toThrow(/changed/);
    expect(activeTrip(state)).toEqual(trip);
  });

  it('reconciles earlier purchases once and clamps repeated steps at the limit', () => {
    const { displayed, state, recipe, napkins } = fixture();
    const expected = displayed.localTrip;
    expected.marks.push({ key: napkins.key, purchased: true });
    state.localTrip = structuredClone(expected);
    const saved = applyRapidEdit(state, displayed, expected, { kind: 'manual', id: expected.manual[0].id, delta: 1 });
    expect(saved.marks).toEqual([{ key: napkins.key, review: true }]);
    const step = { kind: 'servings' as const, id: recipe.id, delta: 1 };
    const limit = applyRapidEdit(state, displayed, saved, { ...step, value: 100 });
    expect(applyRapidEdit(state, displayed, limit, step).selections[0].servings).toBe(100);
  });
});
