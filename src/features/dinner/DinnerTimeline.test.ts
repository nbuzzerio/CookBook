import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleRecipes } from '../../data';
import * as dinner from '../../domain/dinner';
import { snapshotSelection } from '../../domain/trip';
import { DinnerTimeline } from './DinnerTimeline';
import { dinnerMenu } from './menu';

const soup = { ...sampleRecipes[0], name: 'Soup' };
const pasta = { ...sampleRecipes[1], name: 'Pasta' };
const recipes = [soup, pasta];
const selections = [snapshotSelection(soup, 3), snapshotSelection(pasta, 7)];
const replacement = { ...pasta, ingredients: pasta.ingredients.map(item => ({ ...item, optional: !item.optional })) };

function render(library: typeof recipes, selected = selections) {
  return renderToStaticMarkup(createElement(DinnerTimeline, {
    recipes: library, selections: selected, onOpenRecipe: vi.fn(),
  }));
}

describe('dinner timing eligibility', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['missing source', [soup], selections],
    ['changed ingredients', [soup, replacement], selections],
    ['changed base yield', [soup, { ...pasta, servings: 17 }], selections],
    ['renamed recipe', [soup, { ...pasta, name: 'New name' }], selections],
    ['incoming trip with a different snapshot', recipes, [selections[0], snapshotSelection(replacement, 7)]],
  ] as const)('withholds the entire menu before calculating anything for a %s', (_, library, selected) => {
    const suggest = vi.spyOn(dinner, 'suggestDinnerTime');
    const calculate = vi.spyOn(dinner, 'createDinnerPlan');
    expect(dinnerMenu([...library], [...selected]).changed).toBe(true);
    const html = render([...library], [...selected]);
    expect(html).toContain('Pasta');
    expect(html).toContain('href="#/shopping"');
    expect(html).not.toMatch(/dinner-combined|dinner-recipe-grid|Open cooking view|dinner-serve-at/);
    expect(suggest).not.toHaveBeenCalled();
    expect(calculate).not.toHaveBeenCalled();
  });

  it('allows independently scaled selections, ignores extra fields and resumes after explicit refresh', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => null } });
    const annotated = { ...pasta, ingredients: pasta.ingredients.map(item => ({ ...item, extension: 'ignored' })) };
    expect(dinnerMenu([soup, annotated], selections).changed).toBe(false);
    expect(render([soup, annotated])).toContain('dinner-combined');
    const refreshed = [selections[0], snapshotSelection(replacement, 7)];
    const html = render([soup, replacement], refreshed);
    expect(html).toContain('3 servings');
    expect(html).toContain('7 servings');
    expect(html).toContain('dinner-combined');
  });
});
