import { z } from 'zod';
import { shoppingCompletionKey, type ShoppingChecklist } from '../features/shopping/checklist';
import { departments, requirement, sourceKey, tripRows } from './groceries';
import { ingredientSchema, recipeSchema, type Ingredient, type Recipe } from './schema';
import { aggregateShopping, legacyIngredientKey, type ShoppingSelection } from './shopping';

export { departments, requirement, tripRows, type Contribution, type Department, type TripRow } from './groceries';

const department = z.enum(departments);
const distinct = <T>(values: T[]) => new Set(values).size === values.length;
const snapshotIngredient = ingredientSchema.strict();
const selectionSchema = z.object({
  recipeId: recipeSchema.shape.id,
  name: recipeSchema.shape.name,
  baseServings: recipeSchema.shape.servings,
  servings: z.number().min(1).max(100),
  ingredients: z.array(snapshotIngredient).min(1).max(300)
    .refine(items => distinct(items.map(i => i.id)), 'Duplicate ingredient IDs'),
}).strict();
export const manualItemSchema = z.object({
  id: z.uuid(),
  name: recipeSchema.shape.name,
  quantity: ingredientSchema.shape.quantity,
  unit: z.string().trim().min(1).max(80).optional(),
  quantityText: ingredientSchema.shape.quantityText,
  department: department.optional(),
}).strict().refine(item => !(item.unit && item.quantity === undefined), 'A unit needs a quantity')
  .refine(item => !(item.quantityText && item.quantity !== undefined), 'Choose a number or a description');

const adjustment = z.number().min(0).max(1e15).optional();
const markSchema = z.object({
  key: z.string().min(1).max(65536),
  department: department.optional(),
  available: adjustment,
  covered: z.boolean().optional(),
  buy: adjustment,
  purchased: z.boolean().optional(),
  hidden: z.boolean().optional(),
  review: z.boolean().optional(),
}).strict();

export type TripSelection = z.infer<typeof selectionSchema>;
export type ManualItem = z.infer<typeof manualItemSchema>;
export type RowMark = z.infer<typeof markSchema>;

const tripData = z.object({
  tripId: z.uuid(),
  selections: z.array(selectionSchema).max(500)
    .refine(items => distinct(items.map(i => i.recipeId)), 'Duplicate shopping recipe IDs'),
  manual: z.array(manualItemSchema).max(500)
    .refine(items => distinct(items.map(i => i.id)), 'Duplicate grocery IDs'),
  marks: z.array(markSchema).max(150500)
    .refine(items => distinct(items.map(i => i.key)), 'Duplicate shopping marks'),
}).strict();
export type Trip = z.infer<typeof tripData>;

export const tripSchema = tripData.superRefine((trip, ctx) => {
  // Zod can reach refinements after range errors. Do not scale invalid servings.
  if (ctx.issues.length || !trip.marks.length) return;
  const rows = new Map(tripRows(trip).map(row => [row.key, row]));
  trip.marks.forEach((mark, index) => {
    const row = rows.get(mark.key);
    const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['marks', index], message });
    if (!row) issue('Shopping mark has no corresponding grocery');
    else if (mark.hidden && !mark.purchased) issue('Only purchased groceries can be hidden');
    else if (mark.purchased && row.atHome) issue('A covered grocery cannot be marked purchased');
    else if (mark.covered && (mark.available !== undefined || mark.buy !== undefined)) {
      issue('Full availability cannot include numeric adjustments');
    }
    else if (row.quantity === undefined && (mark.available !== undefined || mark.buy !== undefined)) {
      issue('A numeric adjustment needs a numeric grocery amount');
    }
  });
});

export function emptyTrip(): Trip {
  return { tripId: crypto.randomUUID(), selections: [], manual: [], marks: [] };
}

const copyIngredient = ingredientSchema.strip();
export function snapshotSelection(recipe: Recipe, servings: number): TripSelection {
  // Imports can carry arbitrary extensions. Never include those, steps, or notes in a trip.
  return selectionSchema.parse({
    recipeId: recipe.id, name: recipe.name, baseServings: recipe.servings, servings,
    ingredients: recipe.ingredients.map(item => copyIngredient.parse(item)),
  });
}

function hasWork(mark: RowMark) {
  return mark.purchased || mark.review || mark.covered || mark.available !== undefined || mark.buy !== undefined;
}

/** Run within the same save as every edit. Returning to an old quantity can't revive a check. */
export function reconcileTrip(before: Trip, after: Trip): Trip {
  if (before.tripId !== after.tripId || !before.marks.length) return after;
  const previous = tripRows(before);
  const byKey = new Map(previous.map(row => [row.key, row]));
  const changedSources = new Set(previous.filter(row => hasWork(row.mark))
    .flatMap(row => row.contributions.map(sourceKey)));
  const marks: RowMark[] = [];
  for (const row of tripRows(after)) {
    const prior = byKey.get(row.key);
    const mark = { ...row.mark };
    if (prior && requirement(prior) !== requirement(row) && hasWork(prior.mark)) {
      delete mark.available;
      delete mark.buy;
      delete mark.covered;
      delete mark.purchased;
      delete mark.hidden;
      mark.review = true;
    } else if (!prior && row.contributions.some(source => changedSources.has(sourceKey(source)))) {
      // An edit moved a source into another unit, preparation or identity.
      mark.review = true;
    } else if (mark.purchased && (row.atHome || (prior?.mark.purchased && prior.purchase !== row.purchase))) {
      delete mark.purchased;
      mark.review = !row.atHome;
    }
    if (!mark.purchased) delete mark.hidden;
    if (hasWork(mark) || mark.department) marks.push(mark);
  }
  return { ...after, marks };
}

/** Map only verifiable v1 completion keys. The caller retains the raw plan and checklist. */
export function migrateTrip(recipes: Recipe[], plan: ShoppingSelection[], checklist: ShoppingChecklist) {
  const trip = emptyTrip();
  const library = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const selections = new Map(plan.map(selection => [selection.recipeId, selection]));
  const oldKeys = new Map<string, string>();
  const first = new Map<string, Ingredient>();
  const ambiguous = new Set<string>();
  for (const { recipeId, servings } of selections.values()) {
    const recipe = library.get(recipeId);
    if (!recipe || !Number.isFinite(servings) || servings < 1 || servings > 100) continue;
    trip.selections.push(snapshotSelection(recipe, servings));
    for (const item of recipe.ingredients) {
      const key = legacyIngredientKey(item);
      oldKeys.set(sourceKey({ recipeId, ingredientId: item.id, name: recipe.name }), key);
      const other = first.get(key);
      if (!other) first.set(key, item);
      // The old completion stored just one name, one all-optional flag and
      // one text amount, even for several different contributions.
      else if (item.name !== other.name || item.optional !== other.optional || item.quantityText) ambiguous.add(key);
    }
  }
  const oldRows = aggregateShopping(recipes, trip.selections);
  const completion = new Map(oldRows.map(item => [item.key, shoppingCompletionKey(item)]));
  const checked = new Set(checklist.checked);
  const hidden = new Set(checklist.hidden);
  const valid = new Set(completion.values());
  let incomplete = checklist.checked.some(key => !valid.has(key)) || checklist.hidden.some(key => !checked.has(key));
  for (const row of tripRows(trip)) {
    const old = row.contributions.map(source => oldKeys.get(sourceKey(source))!);
    const keys = old.map(key => completion.get(key)!);
    if (!keys.some(key => checked.has(key))) continue;
    if (keys.every(key => checked.has(key)) && !old.some(key => ambiguous.has(key))) {
      const mark: RowMark = { key: row.key, purchased: true };
      if (keys.every(key => hidden.has(key))) mark.hidden = true;
      else if (keys.some(key => hidden.has(key))) incomplete = true;
      trip.marks.push(mark);
    } else {
      incomplete = true;
      trip.marks.push({ key: row.key, review: true });
    }
  }
  const issues: string[] = [];
  if (trip.selections.length !== plan.length) issues.push('missing or repeated recipe selections');
  if (incomplete) issues.push('unmatched, ambiguous or partial grocery checks');
  const warning = issues.length ? 'Review the migrated trip for ' + issues.join(' and ')
    + '. The original plan and checklist are retained in recovery copies.' : '';
  return { trip, warning };
}

