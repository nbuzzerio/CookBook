import { useState } from 'react';
import { z } from 'zod';
import { emptyTrip, manualItemSchema, snapshotSelection, tripRows, type ManualItem, type RowMark, type Trip, type TripRow } from '../../domain/trip';
import { activeTrip, editTrip, finishSharedTrip, shareTrip, useSharedTrip as selectHouseholdTrip, type Cookbook } from '../../sync/model';
import { afterSave, activity } from '../../sync/engine';
import { assertLibrary, change, refresh } from '../../sync/store';
import { same } from '../../sync/protocol';
import { useRapidEdits, withMark } from './rapidEdits';

export function useTripActions(cookbook: Cookbook) {
  const trip = activeTrip(cookbook);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(0);
  const submit = useRapidEdits(cookbook);

  async function attempt<T>(work: () => Promise<T>) {
    setError('');
    setSaving(count => count + 1);
    try {
      return await work();
    } catch (cause) {
      setError(cause instanceof z.ZodError ? cause.issues[0].message : cause instanceof Error ? cause.message : 'The trip could not be saved.');
      void refresh().catch(() => {});
      return false as const;
    } finally {
      setSaving(count => count - 1);
    }
  }
  function save(work: (s: Cookbook) => void, archive?: string) {
    return attempt(async () => {
      let sharedChange = false;
      await change(s => {
        assertLibrary(s, cookbook);
        if (s.usingShared !== cookbook.usingShared || !same(activeTrip(s), trip)) {
          throw new Error('The trip changed on another screen. Review the current list and try again.');
        }
        const previous = s.sharedTrip;
        work(s);
        sharedChange = previous !== s.sharedTrip;
      }, archive);
      if (sharedChange) afterSave();
      return true;
    });
  }
  function edit(fields: Partial<Trip>, archive?: string) {
    return save(s => editTrip(s, trip, { ...trip, ...fields }), archive);
  }
  function mark(row: TripRow, changes: Partial<RowMark>) {
    return save(s => editTrip(s, trip, withMark(trip, row, changes)));
  }
  async function toggle(row: TripRow) {
    const saved = await attempt(() => submit({ kind: 'check', id: row.key }));
    return saved ? { purchased: saved.marks.some(m => m.key === row.key && m.purchased) } : undefined;
  }
  function stepManual(id: string, delta: number) {
    return attempt(() => submit({ kind: 'manual', id, delta }));
  }
  function stepServings(id: string, delta: number) {
    return attempt(() => submit({ kind: 'servings', id, delta }));
  }
  function bulk(reset: boolean) {
    return edit({ marks: trip.marks.map(m => {
      if (!m.purchased) return m;
      if (!reset) return { ...m, hidden: true };
      const copy = { ...m };
      delete copy.purchased;
      delete copy.hidden;
      return copy;
    }) });
  }
  function grocery(item: ManualItem, previous?: ManualItem, staple = false) {
    return save(s => {
      if (previous && !trip.manual.some(m => same(m, previous))) throw new Error('This grocery changed. Reopen its details and try again.');
      const manual = previous ? trip.manual.map(m => m.id === previous.id ? item : m) : [...trip.manual, item];
      // A department correction from the manual editor must also supersede
      // any earlier row override, even when combined with a recipe.
      let marks = trip.marks;
      if (previous && item.department !== previous.department) {
        const row = tripRows({ ...trip, manual }).find(r => r.contributions.some(c => c.manualId === item.id));
        if (row) {
          const mark = { ...row.mark };
          if (item.department) mark.department = item.department;
          else delete mark.department;
          marks = [...marks.filter(m => m.key !== row.key), mark];
        }
      }
      editTrip(s, trip, { ...trip, manual, marks });
      if (staple) {
        if (s.staples.length >= 500) throw new Error('Remove a staple to make room for another.');
        s.staples.push(manualItemSchema.parse({ ...item, id: crypto.randomUUID() }));
      }
    });
  }
  function addRecipe(recipeId: string) {
    const recipe = cookbook.recipes.find(r => r.id === recipeId)!;
    const selected = trip.selections.find(selection => selection.recipeId === recipeId);
    if (selected && !confirm('Replace these saved ingredients with the current recipe? Requirements may change. Check the list again after updating.')) return;
    return save(s => {
      if (!same(recipe, s.recipes.find(r => r.id === recipeId))) throw new Error('This recipe changed. Choose it again.');
      const entry = snapshotSelection(recipe, selected?.servings ?? recipe.servings);
      const selections = selected ? trip.selections.map(old => old === selected ? entry : old) : [...trip.selections, entry];
      editTrip(s, trip, { ...trip, selections });
    }, selected ? 'Before refreshing trip ingredients' : undefined);
  }
  function share() {
    if (!confirm(`Share a copy with everyone in “${cookbook.boundSpace?.name}”? Recipe names, servings, ingredients, groceries, departments, pantry and purchase amounts, and checks will sync. Private reminders and your staple collection stay here. You’ll be editing the household copy.`)) return;
    return save(s => {
      if (!activity().shoppingTrip) throw new Error('Connect to a household service that supports trips.');
      shareTrip(s, trip);
    }, 'Before sharing a shopping trip');
  }
  function finish() {
    const shared = cookbook.usingShared;
    if (!confirm(shared
      ? 'Finish the household trip for everyone? You’ll return to your separate private list. A recovery copy will be saved here.'
      : 'Start a new private trip? This clears the current groceries and checks. Your recipes, notes and staples stay. A recovery copy will be saved here.')) return;
    return save(s => shared ? finishSharedTrip(s, trip) : editTrip(s, trip, emptyTrip()), 'Before finishing a shopping trip');
  }
  function openCopy(index: number) {
    if (!confirm('Open this backup copy as your private trip? Your current private trip will take its place in saved copies.')) return;
    return save(s => {
      if (!s.restoredTrips || !same(s.restoredTrips, cookbook.restoredTrips) || s.usingShared) throw new Error('Reopen the list and select a saved copy again.');
      const copy = s.restoredTrips[index];
      s.restoredTrips[index] = s.localTrip;
      s.localTrip = { ...copy, tripId: crypto.randomUUID() };
    });
  }
  function switchTrip() {
    return save(s => {
      if (s.sharedTrip?.tripId !== cookbook.sharedTrip?.tripId) throw new Error('The household trip changed. Check the list again.');
      selectHouseholdTrip(s, !s.usingShared);
    });
  }
  return { error, busy: saving > 0, setError, edit, mark, toggle, stepManual, stepServings, bulk, grocery, addRecipe, share, finish, openCopy, switchTrip,
    forget: (item: ManualItem) => save(s => { s.staples = s.staples.filter(m => m.id !== item.id); }) };
}
export type TripActions = ReturnType<typeof useTripActions>;
