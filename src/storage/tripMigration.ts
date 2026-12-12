import { z } from 'zod';
import { recipeSchema, type Recipe } from '../domain/schema';
import { migrateTrip } from '../domain/trip';
import { STORAGE_PREFIX } from './persistence';

const planEntry = z.object({ recipeId: recipeSchema.shape.id, servings: z.number().min(1).max(100) });
const key = z.string().min(1);

/** Preserve recoverable entries even when another entry or envelope is corrupt. */
export function readLegacyTrip(recipes: Recipe[], entries: [string, string][]) {
  const saved = new Map(entries);
  let damaged = false;
  function read(name: string, fallback: unknown): unknown {
    const value = saved.get(STORAGE_PREFIX + name);
    if (value === undefined) return fallback;
    try {
      const envelope = JSON.parse(value);
      if (envelope.version === 1) return envelope.value;
    } catch { /* Keep the raw text in the recovery copy. */ }
    damaged = true;
    return fallback;
  }
  function valid<T>(input: unknown, schema: z.ZodType<T>): T[] {
    if (!Array.isArray(input)) { damaged = true; return []; }
    return input.flatMap(value => {
      const parsed = schema.safeParse(value);
      if (parsed.success) return [parsed.data];
      damaged = true;
      return [];
    });
  }
  const plan = valid(read('shopping-plan', []), planEntry);
  if (new Set(plan.map(entry => entry.recipeId)).size !== plan.length) damaged = true;
  const list = read('shopping-checklist', { checked: [], hidden: [] }) as Record<string, unknown> | null;
  const result = migrateTrip(recipes, plan, {
    checked: valid(list?.checked, key),
    hidden: valid(list?.hidden, key),
  });
  if (damaged) result.warning += ' Some saved shopping entries were damaged or duplicated. Download recovery copies in Advanced sync settings to review the originals.';
  return result;
}
