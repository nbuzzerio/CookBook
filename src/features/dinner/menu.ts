import type { Recipe } from '../../domain/schema';
import { snapshotSelection, type TripSelection } from '../../domain/trip';
import { same } from '../../sync/protocol';

/** Both the shopping link and the route require every saved selection to match. */
export function dinnerMenu(recipes: Recipe[], selections: TripSelection[]) {
  const library = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const menu = selections.map(entry => {
    const recipe = library.get(entry.recipeId);
    return { entry, recipe, changed: !recipe || !same(snapshotSelection(recipe, entry.servings), entry) };
  });
  return { menu, changed: menu.some(item => item.changed) };
}
