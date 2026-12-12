import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleRecipes } from '../../data';
import { emptyTrip, snapshotSelection, tripRows, type ManualItem, type RowMark, type Trip } from '../../domain/trip';
import type { TripActions } from './actions';
import { GroceryRow } from './GroceryRow';
import { purchaseList } from './purchaseList';
import { TripPlan } from './TripPlan';

const recipe = {
  ...sampleRecipes[0], name: 'Pasta bake', servings: 4,
  ingredients: [
    { ...sampleRecipes[0].ingredients.find(i => i.shoppingKey === 'milk')!, quantity: 1 },
    { ...sampleRecipes[0].ingredients.find(i => i.quantityText === 'to taste')!, preparation: 'Freshly ground', optional: true },
  ],
};
const actions: TripActions = {
  error: '', busy: false, setError: vi.fn(), edit: vi.fn(), mark: vi.fn(), bulk: vi.fn(), grocery: vi.fn(),
  toggle: vi.fn(), stepManual: vi.fn(), stepServings: vi.fn(), addRecipe: vi.fn(), share: vi.fn(), finish: vi.fn(), openCopy: vi.fn(), switchTrip: vi.fn(), forget: vi.fn(),
};

function fixture(): Trip {
  const trip = emptyTrip();
  trip.selections.push(snapshotSelection(recipe, 6));
  trip.manual = [
    { id: crypto.randomUUID(), name: 'Milk', quantity: 0.5, unit: 'cup' },
    { id: crypto.randomUUID(), name: 'Eggs', quantity: 6 },
    { id: crypto.randomUUID(), name: 'Bread' },
    { id: crypto.randomUUID(), name: 'Paper towels' },
    { id: crypto.randomUUID(), name: 'Soap', quantityText: 'small bottle' },
  ];
  const work: Record<string, Omit<RowMark, 'key'>> = {
    Milk: { available: 0.5, buy: 3 },
    Eggs: { covered: true },
    Bread: { purchased: true },
    'Paper towels': { purchased: true, hidden: true },
    'Black pepper': { review: true },
  };
  trip.marks = tripRows(trip).filter(row => work[row.name]).map(row => ({ key: row.key, ...work[row.name] }));
  return trip;
}

describe('copy and print', () => {
  it('exports only outstanding purchases, including overrides, qualifiers and relevant reminders', () => {
    const trip = fixture();
    const text = purchaseList(trip, tripRows(trip), { [recipe.id]: 'Lactose free\nBlue carton', unrelated: 'Private reminder' });
    expect(text).toContain('Pasta bake · 6 servings\n  Shopping note: Lactose free\n    Blue carton');
    expect(text).not.toContain('Private reminder');
    expect(text).toContain('DAIRY AND EGGS\n[ ] 3 cups Milk');
    expect(text).toContain('[ ] to taste Black pepper — Freshly ground (optional) (review amount)');
    expect(text).toContain('HOUSEHOLD SUPPLIES\n[ ] small bottle Soap');
    expect(text.match(/\[ \]/g)).toHaveLength(3);
    expect(text).not.toMatch(/Paper towels|Bread|Eggs|2 cups Milk/);
  });

  it('uses the suggestion after clearing an override and reports a finished list', () => {
    const trip = fixture();
    trip.marks.forEach(mark => { delete mark.buy; });
    expect(purchaseList(trip, tripRows(trip), {})).toContain('[ ] 1½ cups Milk');
    trip.marks = tripRows(trip).map(row => ({ key: row.key, purchased: true }));
    const text = purchaseList(trip, tripRows(trip), {});
    expect(text).toContain('No outstanding groceries.');
    expect(text).not.toContain('[ ]');
  });
});

describe('grocery rows', () => {
  function render(name: string) {
    const trip = fixture();
    const row = tripRows(trip).find(candidate => candidate.name === name)!;
    return renderToStaticMarkup(createElement(GroceryRow, { row, trip, actions, toggle: vi.fn(), editManual: vi.fn(), updateDraft: vi.fn() }));
  }

  it('shows the purchase target, preserves the total and keeps detailed math collapsed', () => {
    const html = render('Milk');
    expect(html).toContain('3 cups');
    expect(html).toContain('2 cups needed');
    expect(html).toContain('aria-label="Details for Milk"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(/Pasta bake|Manual addition|<form/);
  });

  it('distinguishes a purchase from full availability, and exposes pending review', () => {
    expect(render('Bread')).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
    expect(render('Eggs')).not.toContain('type="checkbox"');
    const open = render('Black pepper');
    expect(open).toContain('to taste');
    expect(open).toContain('Optional');
    expect(open).toContain('Review');
    expect(open).not.toContain('checked=');
  });
});

describe('trip planning', () => {
  afterEach(() => vi.unstubAllGlobals());

  function render(recipes: typeof sampleRecipes, wide = false) {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: wide }) });
    const staples: ManualItem[] = [{ id: crypto.randomUUID(), name: 'Biscuits' }];
    return renderToStaticMarkup(createElement(TripPlan, {
      recipes, trip: fixture(), staples, notes: { [recipe.id]: 'Buy <b>fresh</b>' }, actions, shared: false,
    }));
  }

  it('keeps a compact mobile plan with reachable notes and safe text', () => {
    const html = render([recipe]);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('View shopping notes');
    expect(html).toContain('Buy &lt;b&gt;fresh&lt;/b&gt;');
    expect(html).toContain('aria-label="Add staple Biscuits"');
    expect(html).toContain('aria-label="Pasta bake servings">6');
    expect(html).toContain('Time this dinner');
  });

  it('keeps the saved version visible and offers refresh only if a replacement exists', () => {
    const replaced = render([{ ...recipe, name: 'Revised pasta' }], true);
    expect(replaced).toContain('aria-expanded="true"');
    expect(replaced).toContain('Pasta bake');
    expect(replaced).toContain('Use current ingredients');
    expect(replaced).not.toContain('Time this dinner');
    const missing = render([], true);
    expect(missing).toContain('Recipe unavailable');
    expect(missing).toContain('Remove Pasta bake from shopping list');
    expect(missing).not.toContain('Use current ingredients');
  });
});
