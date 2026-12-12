import { describe, expect, it } from 'vitest';
import { sampleRecipes } from '../data';
import type { Ingredient, Recipe } from './schema';
import { aggregateShopping } from './shopping';
import { shoppingCompletionKey } from '../features/shopping/checklist';
import {
  emptyTrip, manualItemSchema, migrateTrip, reconcileTrip, snapshotSelection, tripRows, tripSchema,
  type ManualItem, type RowMark, type Trip,
} from './trip';

function milk(id: string, extra: Partial<Ingredient> = {}): Ingredient {
  return {
    id, componentId: sampleRecipes[0].components[0].id, shoppingKey: 'milk', name: 'Milk',
    quantity: 1, unit: 'cup', scalable: true, optional: false, groceryCategory: 'Dairy', ...extra,
  };
}
const meal = (id: string, ...ingredients: Ingredient[]): Recipe =>
  ({ ...sampleRecipes[0], id, name: id, servings: 4, ingredients });
const legacyPlan = [{ recipeId: 'soup', servings: 4 }];

describe('legacy shopping fixtures', () => {
  it('reproduces lost distinctions in the old key, and absence after deletion', () => {
    const soup = meal('soup', milk('first'), milk('second', { preparation: 'Powdered', optional: true }));
    const old = aggregateShopping([soup], legacyPlan);
    expect(old).toHaveLength(1);
    expect(old[0]).toMatchObject({ quantity: 2, optional: false, preparations: ['Powdered'] });
    expect(aggregateShopping([], legacyPlan)).toEqual([]);
    const swapped = meal('soup', milk('first', { optional: true }), milk('second', { preparation: 'Powdered' }));
    expect(shoppingCompletionKey(old[0])).toEqual(shoppingCompletionKey(aggregateShopping([swapped], legacyPlan)[0]));
  });
});

function tripFor(...ingredients: Ingredient[]): Trip {
  return { ...emptyTrip(), selections: [snapshotSelection(meal('soup', ...ingredients), 4)] };
}
function manual(name: string, item: Partial<ManualItem> = {}): ManualItem {
  return { id: crypto.randomUUID(), name, ...item };
}
function marked(trip: Trip, values: Omit<RowMark, 'key'>): Trip {
  const mark = { key: tripRows(trip)[0].key, ...values };
  return { ...trip, marks: [mark] };
}

describe('immutable shopping sources', () => {
  it('keeps only authored shopping fields and rejects extensions on the wire', () => {
    const recipe = meal('soup', milk('milk', { private: 'not a grocery' }));
    const before = structuredClone(recipe);
    const selection = snapshotSelection(recipe, 6);
    expect(recipe).toEqual(before);
    expect(selection).toEqual({
      recipeId: 'soup', name: 'soup', baseServings: 4, servings: 6, ingredients: [milk('milk')],
    });
    const trip = { ...emptyTrip(), selections: [selection] };
    expect(tripSchema.safeParse(trip).success).toBe(true);
    for (const bad of [
      { ...trip, shoppingNotes: {} },
      { ...trip, selections: [selection, selection] },
      { ...trip, selections: [{ ...selection, notes: ['private'] }] },
      { ...trip, selections: [{ ...selection, ingredients: recipe.ingredients }] },
      { ...trip, selections: [{ ...selection, ingredients: [milk('a'), milk('a')] }] },
      { ...trip, selections: [{ ...selection, ingredients: [milk('a', { quantity: undefined })] }] },
      { ...trip, selections: [{ ...selection, ingredients: [milk('a', { quantity: undefined, quantityText: 'to taste' })] }] },
    ]) expect(tripSchema.safeParse(bad).success).toBe(false);
    recipe.ingredients[0].quantity = 20;
    expect(tripRows(trip)[0].amount).toBe('1½ cups');
  });

  it('scales distinct selections independently from the original amounts, with full provenance', () => {
    const before = structuredClone(sampleRecipes);
    const trip = {
      ...emptyTrip(),
      selections: [snapshotSelection(sampleRecipes[0], 6), snapshotSelection(sampleRecipes[1], 12)],
    };
    const initialRows = tripRows(trip);
    const garlic = initialRows.find(row => row.name === 'Garlic')!;
    expect(garlic.amount).toBe('8½ cloves');
    expect(garlic.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ ingredientId: expect.any(String), recipeId: sampleRecipes[0].id, quantity: 1.5 }),
      expect.objectContaining({ ingredientId: expect.any(String), recipeId: sampleRecipes[0].id, quantity: 1 }),
      expect.objectContaining({ ingredientId: expect.any(String), recipeId: sampleRecipes[1].id, quantity: 6 }),
    ]));
    for (const count of [1, 100, 5, 11, 29, 7, 6]) {
      trip.selections[0].servings = count;
      const total = tripRows(trip).find(row => row.key === garlic.key)!.quantity;
      expect(total).toBeCloseTo(5 * count / 12 + 6, 9);
    }
    expect(tripRows(trip)).toEqual(initialRows);
    expect(tripRows({ ...trip, selections: [...trip.selections].reverse() })).toEqual(initialRows);
    expect(sampleRecipes).toEqual(before);
  });

  it('combines only known dimensions, converts source quantities, and preserves counts and contextual units', () => {
    const inputs = [
      milk('a', { quantity: 8, unit: 'ounces' }), milk('b', { unit: 'pounds' }),
      milk('c', { quantity: 250, unit: 'g' }), milk('d', { unit: 'kg' }),
      milk('e', { quantity: 24, unit: 'teaspoons' }), milk('f', { quantity: 8, unit: 'tbsp' }), milk('g'),
      milk('h', { quantity: 250, unit: 'ml' }), milk('i', { unit: 'liters' }),
      milk('j', { unit: undefined }), milk('k', { unit: 'cans' }), milk('l', { unit: 'can' }),
      milk('m', { unit: 'package' }), milk('n', { unit: 'bunch' }), milk('o', { unit: 'cloves' }),
    ];
    const trip = tripFor(...inputs);
    const rows = tripRows(trip);
    expect(rows.map(row => row.amount).sort()).toEqual([
      '1½ lb', '1¼ kg', '2 cups', '1¼ L', '1', '2 cans', '1 package', '1 bunch', '1 clove',
    ].sort());
    const ounces = rows.find(row => row.unit === 'lb')!.contributions;
    expect(ounces[0]).toMatchObject({ amount: '8 oz', quantity: 0.5 });
    expect(ounces[1]).toMatchObject({ amount: '1 lb', quantity: 1 });
    trip.selections[0].ingredients.reverse();
    expect(tripRows(trip)).toEqual(rows);
  });

  it('keeps distinct ingredient names, shopping identities, preparations and optionality', () => {
    const rows = tripRows(tripFor(
      milk('first'), milk('second', { preparation: 'Powdered', optional: true }),
      milk('third', { preparation: 'Powdered' }), milk('fourth', { name: 'Almond milk' }),
      milk('fifth', { shoppingKey: 'lactose-free-milk' }), milk('sixth', { shoppingKey: 'MILK', unit: 'cups' }),
    ));
    expect(rows).toHaveLength(5);
    expect(rows.filter(row => row.preparation === 'Powdered')).toHaveLength(2);
    expect(rows.filter(row => row.optional)).toHaveLength(1);
    expect(rows.find(row => row.quantity === 2)!.contributions).toHaveLength(2);
  });

  it('counts equal contextual units without deriving a package size', () => {
    const trip = tripFor(milk('a', { unit: 'box' }), milk('b', { unit: 'boxes' }),
      milk('c', { unit: 'bunches', quantity: 2 }), milk('d', { unit: 'dozen' }), milk('e', { unit: '' }));
    expect(tripRows(trip).map(row => row.amount).sort()).toEqual(['1', '1 dozen', '2 boxes', '2 bunches']);
  });

  it('keeps text, ranges, ambiguous suffixes and unrecognized units meaningful and independent', () => {
    const text = { quantity: undefined, unit: undefined, scalable: false };
    const trip = tripFor(
      milk('a', { ...text, quantityText: 'to taste' }),
      milk('b', { ...text, quantityText: '2–3', unit: 'cups' }),
      milk('c', { ...text, quantityText: '2–3', unit: 'cups' }),
      milk('d', { quantityText: 'plus extra' }),
      milk('e', { unit: 'scoop' }), milk('f', { unit: 'scoop' }),
    );
    trip.selections[0].servings = 8;
    const rows = tripRows(trip);
    expect(rows.map(row => row.amount).sort()).toEqual(['to taste', '2–3 cups', '2–3 cups', '2 cups plus extra', '2 scoop', '2 scoop'].sort());
    expect(rows.every(row => row.quantity === undefined && row.purchase === undefined && !row.atHome)).toBe(true);
    expect(tripSchema.safeParse(marked(trip, { buy: 1 })).success).toBe(false);
    expect(tripSchema.safeParse(marked(trip, { available: 1 })).success).toBe(false);
    const covered = marked(trip, { covered: true });
    expect(tripSchema.safeParse(covered).success).toBe(true);
    expect(tripRows(covered)[0].atHome).toBe(true);
  });
});

describe('manual demand and adjustments', () => {
  it('combines only compatible manual demand and preserves each source through edits and removals', () => {
    const extra = manual('Milk', { quantity: 1, unit: 'cup' }), eggs = manual('Eggs', { quantity: 6 });
    const trip = { ...tripFor(milk('base')), manual: [extra, eggs] };
    const rows = tripRows(trip);
    expect(rows).toHaveLength(2);
    const dairy = rows.find(row => row.name === 'Milk')!;
    expect(dairy.amount).toBe('2 cups');
    expect(dairy.contributions).toEqual(expect.arrayContaining([
      expect.objectContaining({ manualId: extra.id, name: 'Milk', quantity: 1 }),
      expect.objectContaining({ recipeId: 'soup', amount: '1 cup' }),
    ]));
    const edited = { ...trip, manual: [{ ...extra, quantity: 2 }, eggs] };
    expect(tripRows(edited).find(row => row.key === dairy.key)!.amount).toBe('3 cups');
    expect(tripRows({ ...edited, manual: [eggs] }).find(row => row.key === dairy.key)!.amount).toBe('1 cup');
    const withoutRecipe = { ...edited, selections: [] };
    expect(tripRows(withoutRecipe).find(row => row.key === dairy.key)!.amount).toBe('2 cups');
    expect(tripRows(withoutRecipe)).toContainEqual(rows.find(row => row.name === 'Eggs'));
    const incompatible = { ...trip, manual: [
      { ...extra, unit: 'oz' }, manual('Milk'), manual('Milk', { quantityText: 'as needed' }),
      manual('Soy milk', { quantity: 1, unit: 'cup' }),
    ] };
    expect(tripRows(incompatible)).toHaveLength(5);
  });

  it('classifies groceries, accepts explicit corrections and leaves authored categories untouched', () => {
    const trip = { ...tripFor(milk('base')), manual: [
      ...['Apples', 'Pork', 'Bread', 'Pasta', 'Marinara', 'Frozen peas', 'Salt', 'Paper towels', 'Mystery'].map(name => manual(name)),
      manual('Soup', { department: 'Canned and jarred goods' }),
    ] };
    expect(tripRows(trip).map(row => row.department)).toEqual([
      'Produce', 'Meat and seafood', 'Dairy and eggs', 'Bakery', 'Pasta, rice and grains',
      'Canned and jarred goods', 'Canned and jarred goods', 'Frozen foods',
      'Herbs, spices and seasonings', 'Household supplies', 'Other',
    ]);
    const key = tripRows(trip).find(row => row.name === 'Milk')!.key;
    const corrected = { ...trip, marks: [{ key, department: 'Frozen foods' as const }] };
    expect(tripRows(corrected).find(row => row.key === key)!.department).toBe('Frozen foods');
    expect(corrected.selections[0].ingredients[0].groceryCategory).toBe('Dairy');
  });

  it('does not accept stale, inconsistent or malformed entries', () => {
    const item = manual('Milk');
    for (const bad of [
      { name: '' }, { id: 'not a uuid' }, { quantity: -1 }, { quantity: Infinity }, { unit: 'lb' },
      { quantity: 1, quantityText: 'maybe' }, { department: 'Nonexistent' }, { secret: 'hidden' },
    ]) expect(manualItemSchema.safeParse({ ...item, ...bad }).success).toBe(false);
    const trip = tripFor(milk('milk'));
    const mark = { key: tripRows(trip)[0].key, purchased: true };
    for (const bad of [
      { ...trip, manual: [item, item] }, { ...trip, marks: [mark, mark] },
      { ...trip, selections: [{ ...trip.selections[0], baseServings: 0 }], marks: [mark] },
      { ...trip, selections: [{ ...trip.selections[0], servings: 0 }], marks: [mark] },
      { ...trip, marks: [{ key: 'orphan', purchased: true }] },
      marked(trip, { hidden: true }), marked(trip, { covered: true, purchased: true }),
      marked(trip, { available: -1 }), marked(trip, { buy: Infinity }),
    ]) expect(tripSchema.safeParse(bad).success).toBe(false);
  });

  it('subtracts like units, clamps demand, allows extra purchases and removes overrides', () => {
    const trip = { ...tripFor(milk('milk', { quantity: 2 })), manual: [manual('Milk', { unit: 'tbsp', quantity: 8 })] };
    const partial = marked(trip, { available: 1 });
    const override = marked(trip, { available: 1, buy: 4 });
    expect(tripRows(partial)[0]).toMatchObject({ quantity: 2.5, suggested: 1.5, purchase: 1.5, amount: '1½ cups' });
    expect(tripRows(override)[0]).toMatchObject({ suggested: 1.5, purchase: 4, amount: '4 cups' });
    expect(tripRows(reconcileTrip(override, partial))).toEqual(tripRows(partial));
    for (const values of [{ covered: true }, { available: 20 }]) {
      expect(tripRows(marked(trip, values))[0]).toMatchObject({ suggested: 0, purchase: 0, atHome: true });
    }
    const tiny = tripFor(milk('a', { quantity: 0.1 }), milk('b', { quantity: 0.2 }));
    expect(tripRows(marked(tiny, { available: 0.3 }))[0].purchase).toBe(0);
  });

  it('reopens only changed requirements with review, even if the previous quantity returns', () => {
    const trip = { ...tripFor(milk('base')), manual: [manual('Eggs', { quantity: 12 })] };
    const before: Trip = {
      ...trip,
      marks: tripRows(trip).map(row => ({ key: row.key, purchased: true, hidden: true, available: 0.5, buy: 1, department: 'Other' })),
    };
    const after = reconcileTrip(before, { ...before, selections: [{ ...before.selections[0], servings: 8 }] });
    const rows = tripRows(after);
    expect(rows.find(row => row.name === 'Milk')).toMatchObject({ quantity: 2, purchase: 2, department: 'Other' });
    expect(rows.find(row => row.name === 'Milk')!.mark).toEqual({ key: expect.any(String), review: true, department: 'Other' });
    expect(rows.find(row => row.name === 'Eggs')).toEqual(tripRows(before).find(row => row.name === 'Eggs'));
    const reverted = reconcileTrip(after, { ...after, selections: before.selections });
    expect(reverted.marks).toEqual(after.marks);
    const removed = reconcileTrip(reverted, { ...reverted, selections: [] });
    expect(removed.marks).toHaveLength(1);
    expect(removed.marks[0].purchased).toBe(true);
  });

  it('invalidates prior progress when manual identities, quantities or purchase targets change', () => {
    const item = manual('Eggs', { quantity: 6 });
    const checked = marked({ ...emptyTrip(), manual: [item] }, { purchased: true, hidden: true });
    for (const change of [{ quantity: 12 }, { name: 'Apples' }, { unit: 'box' }]) {
      const edited = reconcileTrip(checked, { ...checked, manual: [{ ...item, ...change }] });
      expect(edited.marks).toEqual([{ key: expect.any(String), review: true }]);
    }
    const changed = reconcileTrip(checked, marked(checked, { ...checked.marks[0], buy: 12 }));
    expect(changed.marks).toEqual([{ key: checked.marks[0].key, buy: 12, review: true }]);
    expect(reconcileTrip(checked, { ...checked, marks: [] }).marks).toEqual([]);
  });
});

describe('legacy trip recovery', () => {
  it('leaves inseparable old optional work open for review', () => {
    const soup = meal('soup', milk('first'), milk('second', { preparation: 'Powdered', optional: true }));
    const old = shoppingCompletionKey(aggregateShopping([soup], legacyPlan)[0]);
    const migrated = migrateTrip([soup], legacyPlan, { checked: [old], hidden: [old] });
    expect(migrated.warning).toContain('ambiguous');
    expect(migrated.trip.marks).toHaveLength(2);
    expect(migrated.trip.marks.every(mark => mark.review && !mark.purchased)).toBe(true);
  });

  it('migrates exact old checks, hidden rows, and independent servings without mutating the plan', () => {
    const plan = sampleRecipes.map(recipe => ({ recipeId: recipe.id, servings: recipe.servings / 2 }));
    const oldRows = aggregateShopping(sampleRecipes, plan);
    const garlic = shoppingCompletionKey(oldRows.find(item => item.name === 'Garlic')!);
    const beef = shoppingCompletionKey(oldRows.find(item => item.name === 'Ground beef')!);
    const checklist = { checked: [garlic, beef], hidden: [beef] };
    const { trip, warning } = migrateTrip(sampleRecipes, plan, checklist);
    expect(warning).toBe('');
    expect(tripSchema.parse(trip)).toEqual(trip);
    expect(trip.selections.map(({ recipeId, servings }) => ({ recipeId, servings }))).toEqual(plan);
    expect(tripRows(trip).filter(row => row.mark.hidden).map(row => row.name)).toEqual(['Ground beef']);
    expect(tripRows(trip).filter(row => row.mark.purchased && row.name === 'Garlic')).toHaveLength(2);
    expect(migrateTrip(sampleRecipes, plan, checklist).trip.marks).toEqual(trip.marks);
  });

  it('flags missing sources, stale checks, and partial merges without inventing purchase progress', () => {
    const soup = meal('soup', milk('a'), milk('b', { unit: 'tbsp' }));
    const [first, second] = aggregateShopping([soup], legacyPlan).map(shoppingCompletionKey);
    const result = migrateTrip([soup], [...legacyPlan, { recipeId: 'missing', servings: 4 }], {
      checked: [first, 'stale-key'], hidden: [first],
    });
    expect(result.warning).toMatch(/missing.*partial.*recovery/);
    expect(result.trip.marks).toEqual([{ key: expect.any(String), review: true }]);
    const both = migrateTrip([soup], legacyPlan, { checked: [first, second], hidden: [first, second] });
    expect(both.warning).toBe('');
    expect(both.trip.marks).toEqual([{ key: expect.any(String), hidden: true, purchased: true }]);
  });
});

