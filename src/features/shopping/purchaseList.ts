import { shoppingNoteText, type ShoppingNotes } from '../../domain/shoppingNotes';
import { departments, type Trip, type TripRow } from '../../domain/trip';

/** Copy and print always cover all remaining purchases, independent of screen filters. */
export function purchaseList(trip: Trip, rows: TripRow[], notes: ShoppingNotes) {
  const items = rows.filter(row => !row.mark.purchased && !row.atHome);
  return [
    'COUNTERTOP · SHOPPING LIST', '',
    ...trip.selections.flatMap(s => [`${s.name} · ${s.servings} servings`, ...shoppingNoteText(notes[s.recipeId])]),
    '', ...(!items.length ? ['No outstanding groceries.'] : []),
    ...departments.flatMap(department => {
      const group = items.filter(row => row.department === department);
      if (!group.length) return [];
      return [department.toUpperCase(), ...group.map(row => [
        '[ ]', row.amount, row.name, row.preparation && '— ' + row.preparation,
        row.optional && '(optional)', row.mark.review && '(review amount)',
      ].filter(Boolean).join(' ')), ''];
    }),
  ].join('\n');
}
