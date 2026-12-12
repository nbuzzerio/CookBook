import { amountText, contextualUnits, pluralUnit, scaleIngredient } from './scaling';
import type { Ingredient } from './schema';
import { normalizedUnit } from './shopping';
import type { RowMark, Trip } from './trip';

export const departments = [
  'Produce', 'Meat and seafood', 'Dairy and eggs', 'Bakery', 'Pasta, rice and grains',
  'Canned and jarred goods', 'Frozen foods', 'Herbs, spices and seasonings', 'Household supplies', 'Other',
] as const;
export type Department = typeof departments[number];

function classify(name: string, category?: Ingredient['groceryCategory']): Department {
  if (/\b(frozen|ice cream|popsicles?)\b/i.test(name)) return 'Frozen foods';
  if (category === 'Produce' || category === 'Bakery') return category;
  if (category === 'Dairy') return 'Dairy and eggs';
  if (category === 'Meat') return 'Meat and seafood';
  if (/\b(cleaner|detergent|soap|towels?|tissues?|toilet paper|bleach|trash bags?|sponges?)\b/i.test(name)) return 'Household supplies';
  if (/\b(canned|jarred|stock|broth|sauce|marinara|jam|pickles?|preserves|tomato paste)\b/i.test(name)) return 'Canned and jarred goods';
  if (/\b(pasta|rice|grains?|noodles?|ziti|penne|spaghetti|oats|quinoa|barley|lentils?)\b/i.test(name)) return 'Pasta, rice and grains';
  if (/\b(salt|peppercorns?|black pepper|flakes|powder|spices?|dried|seasoning|oregano|cinnamon|cumin|paprika|mustard|basil|thyme|sage|rosemary)\b/i.test(name)) return 'Herbs, spices and seasonings';
  if (/\b(milk|eggs?|cheese|yogurt|butter|cream)\b/i.test(name)) return 'Dairy and eggs';
  if (/\b(beef|steak|chicken|sausage|pork|salmon|fish|shrimp|seafood|bacon)\b/i.test(name)) return 'Meat and seafood';
  if (/\b(bread|bagels?|rolls?|buns?|muffins?)\b/i.test(name)) return 'Bakery';
  if (/\b(apples?|oranges?|bananas?|berries|lemons?|onions?|potatoes|tomatoes|spinach|garlic|lettuce|peppers?|carrots?|mushrooms?)\b/i.test(name)) return 'Produce';
  return 'Other';
}

export interface Contribution {
  recipeId?: string;
  ingredientId?: string;
  manualId?: string;
  name: string;
  amount: string;
  /** In the row's display unit, even when the original source used another unit. */
  quantity?: number;
}

export interface TripRow {
  key: string;
  name: string;
  preparation?: string;
  optional: boolean;
  department: Department;
  unit: string;
  quantity?: number;
  quantityText?: string;
  contributions: Contribution[];
  mark: RowMark;
  suggested?: number;
  purchase?: number;
  atHome: boolean;
  amount: string;
}

// No inferred density, package size or conversion between US and metric measures.
type Measure = { unit: string; family: string; factor: number };
const measures = new Map<string, Measure>();
function define(family: string, factor: number, unit: string, ...aliases: string[]) {
  for (const alias of [unit.toLowerCase(), ...aliases]) measures.set(alias, { unit, family, factor });
}
define('weight', 1, 'oz');
define('weight', 16, 'lb');
define('metric weight', 1, 'g', 'gram', 'grams');
define('metric weight', 1000, 'kg', 'kilogram', 'kilograms');
define('US volume', 1, 'tsp');
define('US volume', 3, 'tbsp');
define('US volume', 48, 'cup');
define('metric volume', 1, 'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres');
define('metric volume', 1000, 'L', 'liter', 'liters', 'litre', 'litres');
define('count', 1, '');
define('dozen', 1, 'dozen');
for (const unit of contextualUnits) define(unit, 1, unit, pluralUnit(unit));

const fold = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const precise = (value: number) => Number(value.toPrecision(12));

// This is the boundary for future meal components and substitutions. Every source
// contributes an already scaled demand with its own identity and original units.
export interface Demand {
  source: Pick<Contribution, 'recipeId' | 'ingredientId' | 'manualId' | 'name'>;
  shoppingKey: string;
  name: string;
  preparation?: string;
  optional: boolean;
  quantity?: number;
  unit?: string;
  quantityText?: string;
  groceryCategory?: Ingredient['groceryCategory'];
  department?: Department;
}

function demands(trip: Trip): Demand[] {
  const inputs: Demand[] = [];
  for (const selection of trip.selections) {
    const { recipeId, name, baseServings, servings } = selection;
    for (const ingredient of selection.ingredients) {
      const scaled = scaleIngredient(ingredient, baseServings, servings);
      inputs.push({ ...scaled, source: { recipeId, ingredientId: ingredient.id, name } });
    }
  }
  for (const manual of trip.manual) {
    // Only a literal match to both the authored name and key can join a recipe.
    inputs.push({ ...manual, source: { manualId: manual.id, name: manual.name },
      optional: false, shoppingKey: fold(manual.name).replaceAll(' ', '-') });
  }
  return inputs;
}

export function sourceKey(source: Demand['source']) {
  return JSON.stringify([source.recipeId, source.ingredientId, source.manualId]);
}

function groupDemands(inputs: Demand[]) {
  const groups = new Map<string, { input: Demand; measure?: Measure; amount: string }[]>();
  for (const input of inputs) {
    const { name, unit, quantity, quantityText, shoppingKey, optional, preparation, source } = input;
    // Keep ranges, suffixes, unsupported units and unspecified amounts independent.
    const measure = quantity === undefined || quantityText ? undefined : measures.get(normalizedUnit(unit));
    const amount = quantity === undefined ? [quantityText, unit].filter(Boolean).join(' ') : amountText(quantity, measure?.unit ?? unit, quantityText);
    const key = JSON.stringify([shoppingKey.toLowerCase(), fold(name), fold(preparation ?? ''), optional, measure?.family, measure ? null : sourceKey(source)]);
    const group = groups.get(key) ?? [];
    group.push({ input, measure, amount });
    groups.set(key, group);
  }
  return groups;
}

export function aggregateDemands(inputs: Demand[], marks: RowMark[]): TripRow[] {
  const marksByKey = new Map(marks.map(mark => [mark.key, mark]));
  const rows: TripRow[] = [];
  for (const [key, group] of groupDemands(inputs)) {
    // The same inputs must yield the same display units and totals on every device.
    group.sort((a, b) => {
      const left = sourceKey(a.input.source), right = sourceKey(b.input.source);
      return left < right ? -1 : left > right ? 1 : 0;
    });
    const first = group[0].input;
    const total = group.reduce((sum, { input, measure }) => sum + (measure ? input.quantity! * measure.factor : 0), 0);
    const units = group.flatMap(entry => entry.measure ?? []).sort((a, b) => b.factor - a.factor);
    const display = units.find(m => m.factor <= total) ?? units.at(-1);
    const unit = display?.unit ?? '';
    const quantity = display ? precise(total / display.factor) : undefined;
    const quantityText = display ? undefined : group[0].amount;
    const contributions = group.map(({ input, measure, amount }) => ({
      ...input.source, amount, quantity: measure && display ? precise(input.quantity! * measure.factor / display.factor) : undefined,
    }));
    const mark = marksByKey.get(key) ?? { key };
    const department = mark.department ?? group.find(entry => entry.input.department)?.input.department
      ?? classify(first.name, first.groceryCategory);
    const suggested = quantity === undefined ? undefined : mark.covered ? 0 : precise(Math.max(0, quantity - (mark.available ?? 0)));
    const purchase = quantity === undefined ? undefined : mark.covered ? 0 : mark.buy ?? suggested;
    rows.push({
      key, name: first.name, preparation: first.preparation, optional: first.optional, department, unit, quantity, quantityText,
      contributions, mark, suggested, purchase, atHome: !!mark.covered || purchase === 0, amount: amountText(purchase, unit, quantityText),
    });
  }
  return rows.sort((a, b) => departments.indexOf(a.department) - departments.indexOf(b.department)
    || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export function tripRows(trip: Trip): TripRow[] {
  return aggregateDemands(demands(trip), trip.marks);
}

/** Only the full unadjusted requirement determines whether prior work still applies. */
export function requirement(row: TripRow): string {
  return JSON.stringify([row.key, row.unit, row.quantity, row.quantityText]);
}

