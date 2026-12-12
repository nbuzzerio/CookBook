import { useMemo, useState } from 'react';
import { Clock3, Minus, Plus, X } from 'lucide-react';
import { amountText } from '../../domain/scaling';
import type { ManualItem, Trip } from '../../domain/trip';
import type { Recipe } from '../../domain/schema';
import type { ShoppingNotes } from '../../domain/shoppingNotes';
import { dinnerMenu } from '../dinner/menu';
import type { TripActions } from './actions';

type Props = {
  recipes: Recipe[];
  trip: Trip;
  staples: ManualItem[];
  notes: ShoppingNotes;
  actions: TripActions;
  shared: boolean;
};

export function TripPlan({ recipes, trip, staples, notes, actions, shared }: Props) {
  const [expanded, setExpanded] = useState(() => window.matchMedia('(min-width: 860px)').matches);
  const { selections } = trip;
  const available = recipes.filter(recipe => !selections.some(s => s.recipeId === recipe.id));
  const { menu, changed } = useMemo(() => dinnerMenu(recipes, selections), [recipes, selections]);
  return <aside className="shopping-plan">
    <button className="trip-line trip-plan-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span>Recipes ({selections.length}) &amp; staples ({staples.length})</span>
      {expanded ? <Minus size={18}/> : <Plus size={18}/>}
    </button>
    {changed && <p className="trip-error">Recipe changed or unavailable. Saved ingredients kept.</p>}
    {!expanded && menu.some(({ entry }) => notes[entry.recipeId]) && <button className="text-button" onClick={() => setExpanded(true)}>View shopping notes</button>}
    <div hidden={!expanded}>
      <label className="trip-fields">Add a recipe
        <select aria-label="Add a recipe" value="" disabled={!available.length || actions.busy} onChange={e => { if (e.target.value) void actions.addRecipe(e.target.value); }}>
          <option value="">{available.length ? 'Choose from cookbook…' : 'No more recipes'}</option>
          {available.map(r => <option value={r.id} key={r.id}>{r.name}</option>)}
        </select>
      </label>
      {shared && <p className="trip-hint">Choosing a recipe adds its name, ingredients and servings to the household trip.</p>}
      {menu.map(({ entry, recipe, changed }) => {
        const { recipeId, name, servings } = entry;
        const adjust = (delta: number) => actions.stepServings(recipeId, delta);
        return <article key={recipeId} className="shopping-recipe card">
          <div className="trip-line">
            <h3>{name}</h3>
            <button className="btn-icon" aria-label={`Remove ${name} from shopping list`} onClick={() => {
              if (!confirm(`Remove ${name} and its ingredients from this trip? Other groceries will stay.`)) return;
              void actions.edit({ selections: selections.filter(x => x !== entry) }, 'Before removing a trip recipe');
            }}><X size={18}/></button>
          </div>
          {changed && <p className="trip-hint">{recipe ? 'Shopping from an earlier version.' : 'Recipe unavailable. Shopping from saved ingredients.'}
            {recipe && <button className="text-button" onClick={() => void actions.addRecipe(recipeId)}>Use current ingredients</button>}</p>}
          {notes[recipeId] && <div className="shopping-recipe-note">
            <strong>Shopping note</strong><p>{notes[recipeId]}</p>
            {recipe && <a href={`#/recipe/${recipeId}/overview`}>Edit note in recipe</a>}
          </div>}
          <div className="trip-line">
            <span>Servings</span><div className="shopping-stepper">
              <button aria-label={`Fewer servings of ${name}`} disabled={servings <= 1 && !actions.busy} onClick={() => void adjust(-1)}><Minus size={16}/></button>
              <output aria-label={`${name} servings`}>{servings}</output>
              <button aria-label={`More servings of ${name}`} disabled={servings >= 100 && !actions.busy} onClick={() => void adjust(1)}><Plus size={16}/></button>
            </div>
          </div>
        </article>;
      })}
      {!!menu.length && !changed && <a className="text-button" href="#/shopping/timing"><Clock3 size={18}/>Time this dinner</a>}
      <h3>Private staples</h3>
      {!staples.length && <p className="trip-hint">Save a grocery as a staple when you add or edit it. Your favorites stay here between trips.</p>}
      {staples.map(item => <div className="trip-line staple" key={item.id}>
        <button className="text-button" aria-label={`Add staple ${item.name}`} disabled={actions.busy}
          onClick={() => void actions.grocery({ ...item, id: crypto.randomUUID() })}>
          <Plus size={17}/>{item.name} {amountText(item.quantity, item.unit, item.quantityText)}
        </button>
        <button className="btn-icon" aria-label={`Forget staple ${item.name}`} onClick={() => {
          if (confirm(`Forget ${item.name} as a staple? Groceries already on the trip will stay.`)) void actions.forget(item);
        }}><X size={17}/></button>
      </div>)}
    </div>
  </aside>;
}
