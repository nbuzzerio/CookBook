import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { launchBrowser, localURL } from './browser-local.mjs';
import { readLibrary } from './browser-storage.mjs';

const byButton = (page, name) => page.getByRole('button', { name, exact: true });
const timingLink = page => page.getByRole('link', { name: 'Time this dinner' });
const timingPage = page => page.locator('.dinner-combined');
const replacementStep = 'Revised timing fixture';

function replaceIngredient(recipe) {
  const next = structuredClone(recipe);
  next.ingredients[0].quantity += 1;
  next.events[0].title = replacementStep;
  next.totalMinutes += 30;
  return next;
}

async function blocked(page, name) {
  await expect(page.locator('.dinner-empty')).toContainText(name);
  await expect(page.getByRole('link', { name: 'Review shopping list' })).toHaveAttribute('href', '#/shopping');
  await expect(page.locator('.dinner-target, .dinner-starts, .dinner-combined, .dinner-open-recipe')).toHaveCount(0);
  await expect(page.getByText(replacementStep)).toHaveCount(0);
}
async function confirmButton(page, name) {
  page.once('dialog', dialog => dialog.accept());
  await byButton(page, name).click();
}

async function exerciseLocalTiming() {
  const browser = await launchBrowser();
  const base = localURL(5173);
  const shopping = base + '#/shopping';
  const timing = shopping + '/timing';
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const library = await context.newPage();
    const direct = await context.newPage();
    await direct.setViewportSize({ width: 344, height: 840 });
    await page.goto(shopping);
    await expect(page.locator('.trip-plan-toggle')).toBeVisible();
    const [first, second] = (await readLibrary(page)).recipes;
    for (const recipe of [first, second]) {
      await page.getByLabel('Add a recipe').selectOption(recipe.id);
      await expect(page.getByRole('heading', { name: recipe.name, exact: true })).toBeVisible();
    }
    await timingLink(page).click();
    await expect(page.locator('.dinner-recipe')).toHaveCount(2);
    await page.locator('#dinner-serve-at').fill('2031-06-09T18:15');
    await byButton(page, 'Apply time').click();
    await expect(page.locator('.dinner-status')).toContainText('Timing updated');
    const trip = (await readLibrary(page)).localTrip;
    await library.goto(base + '#/settings');
    await library.getByLabel('Import recipe JSON file').setInputFiles({
      name: 'replacement.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replaceIngredient(second))),
    });
    await library.getByRole('radio', { name: /Replace matching/ }).check();
    const preview = library.getByRole('region', { name: 'Review recipe import' });
    await preview.getByRole('button', { name: 'Import recipes' }).click();
    await expect(preview).toHaveCount(0);
    await direct.goto(timing);
    await library.goto(shopping);
    await expect(library.locator('.shopping-plan')).toContainText('Saved ingredients kept');
    await expect(timingLink(library)).toHaveCount(0);
    if (process.argv.includes('--baseline')) {
      for (const p of [page, direct]) await expect(timingPage(p)).toContainText(replacementStep);
      await library.goto(base + '#/settings');
      await confirmButton(library, 'Remove ' + second.name);
      for (const p of [page, direct]) await expect(p.locator('.dinner-recipe')).toHaveCount(1);
      await direct.reload();
      await expect(direct.locator('.dinner-recipe')).toHaveCount(1);
      assert.deepEqual((await readLibrary(page)).localTrip, trip);
      console.log('REPRODUCED hidden timing link bypass on direct and open routes, replacement steps, partial dinner after deletion.');
      return;
    }
    for (const p of [page, direct]) await blocked(p, second.name);
    await direct.reload();
    await blocked(direct, second.name);
    assert.equal(await direct.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual((await readLibrary(page)).localTrip, trip);
    await confirmButton(library, 'Use current ingredients');
    await expect(timingPage(page)).toContainText(replacementStep);
    await expect(page.locator('#dinner-serve-at')).toHaveValue('2031-06-09T18:15');
    const updated = (await readLibrary(page)).localTrip;
    await library.goto(base + '#/settings');
    await confirmButton(library, 'Remove ' + second.name);
    await blocked(page, second.name);
    await direct.reload();
    await blocked(direct, second.name);
    assert.deepEqual((await readLibrary(page)).localTrip, updated);
    await page.getByRole('link', { name: 'Review shopping list' }).click();
    await expect(page.locator('.shopping-plan')).toContainText('Recipe unavailable');
    await expect(timingLink(page)).toHaveCount(0);
    await confirmButton(page, 'Remove ' + second.name + ' from shopping list');
    await timingLink(page).click();
    await expect(page.locator('.dinner-recipe')).toHaveCount(1);
    await expect(page.locator('.dinner-recipe')).toContainText(first.name);
    await expect(page.locator('#dinner-serve-at')).toHaveValue('2031-06-09T18:15');
    console.log('PASS timing route, reload, open sibling, replacement, deletion, recovery and saved time.');
  } finally {
    await browser.close();
  }
}

// browser-sync owns these disposable devices and the real service. Resolve protected
// recipe updates in a sibling tab while the phone's timing page stays mounted.
export async function verifyIncomingTimingChange({ desktop, mobile, base, recipe, idle, manual, importRecipes, shared }) {
  const shopping = base + '#/shopping';
  const source = {
    ...recipe, id: 'timing-change', name: 'Timing side dish',
    ingredients: [{ ...recipe.ingredients[0], name: 'Timing pasta', shoppingKey: 'timing-pasta' }],
  };
  await importRecipes(desktop, [source]);
  await idle(desktop);
  await manual(mobile);
  await expect.poll(async () => (await readLibrary(mobile)).recipes.some(r => r.id === source.id)).toBe(true);
  await desktop.goto(shopping);
  await desktop.getByLabel('Add a recipe').selectOption(source.id);
  await expect.poll(() => shared().selections.some(s => s.recipeId === source.id)).toBe(true);
  await manual(mobile);
  await mobile.goto(shopping + '/timing');
  await expect(mobile.locator('.dinner-recipe')).toHaveCount(2);
  const review = await mobile.context().newPage();
  try {
    await review.goto(base + '#/settings/sync');
    const comparison = review.locator('.sync-comparison').filter({ hasText: source.id });
    async function accept(label) {
      await manual(review);
      await comparison.getByRole('button', { name: label }).click();
      await idle(review);
      await blocked(mobile, source.name);
    }
    await importRecipes(desktop, [replaceIngredient(source)]);
    await idle(desktop);
    await accept('Use shared version on this device');
    await desktop.goto(shopping);
    await confirmButton(desktop, 'Use current ingredients');
    await expect(timingLink(desktop)).toBeVisible();
    await idle(desktop);
    await manual(review);
    await expect(timingPage(mobile)).toContainText(replacementStep);
    await desktop.goto(base + '#/settings');
    await confirmButton(desktop, 'Remove ' + source.name);
    await expect(byButton(desktop, 'Remove ' + source.name)).toHaveCount(0);
    await idle(desktop);
    await accept('Accept deletion on this device');
    await desktop.goto(shopping);
    await confirmButton(desktop, 'Remove ' + source.name + ' from shopping list');
    await expect(timingLink(desktop)).toBeVisible();
    await idle(desktop);
    await manual(review);
    await expect(mobile.locator('.dinner-recipe')).toHaveCount(1);
    await expect(mobile.locator('.dinner-recipe')).toContainText(recipe.name);
    await mobile.goto(shopping);
    console.log('PASS live phone timing invalidation and recovery after incoming replacement and deletion.');
  } finally {
    await review.close();
  }
}

if (import.meta.main) await exerciseLocalTiming();
