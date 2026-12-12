import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchBrowser, localURL } from './browser-local.mjs';
import { readLibrary } from './browser-storage.mjs';

const base = localURL(5173);
const shopping = base + '#/shopping';
const [meat, ziti] = await Promise.all(['mushroom-meatloaf-dinner','spinach-mushroom-baked-ziti'].map(async id =>
  JSON.parse(await readFile('src/data/recipes/' + id + '.json', 'utf8'))));
const browser = await launchBrowser();
const errors = [];
try {
  await mkdir('.qa/trips', { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const row = name => page.locator('.shopping-category li').filter({ has: page.getByText(name, { exact: true }).and(page.locator('.shopping-item-name')) });
  const amount = name => row(name).locator('.shopping-item-amount');
  const check = name => row(name).getByRole('checkbox').first();
  const details = name => button('Details for ' + name).click();
  const trip = async () => (await readLibrary(page)).localTrip;
  async function openPlan() {
    const toggle = page.locator('.trip-plan-toggle');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  }
  async function fits(label) {
    const size = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
    assert.equal(size[1], size[0], 'Page overflow ' + label + ' ' + size);
    assert.equal(await page.locator('.shopping-page, .grocery-dialog, .grocery-detail').evaluateAll(nodes =>
      nodes.some(n => n.scrollWidth > n.clientWidth + 1)), false, 'Panel overflow ' + label);
  }
  async function add(name, qty = '', unit = '', department = '', staple = false) {
    await button('Add grocery').tap();
    const modal = page.getByRole('dialog');
    await modal.getByLabel('Grocery name').fill(name);
    await modal.getByLabel('Quantity or description').fill(qty);
    await modal.getByLabel('Unit', { exact: true }).fill(unit);
    if (department) await modal.getByLabel('Department').selectOption(department);
    if (staple) await modal.getByLabel('Save as a private staple').check();
    await fits('add ' + name);
    await button('Add item').tap();
    await expect(modal).toHaveCount(0);
  }
  await page.goto(shopping);
  await openPlan();
  const before = await readLibrary(page);
  for (const recipe of [meat, ziti]) {
    await page.getByLabel('Add a recipe').selectOption(recipe.id);
    await expect(page.getByLabel(recipe.name + ' servings')).toHaveText(String(recipe.servings));
  }
  for (let i = 0; i < 6; i++) {
    await button('Fewer servings of ' + meat.name).click();
    await expect(page.getByLabel(meat.name + ' servings')).toHaveText(String(11 - i));
    await button('More servings of ' + ziti.name).click();
    await expect(page.getByLabel(ziti.name + ' servings')).toHaveText(String(7 + i));
  }
  await expect(amount('Garlic')).toHaveText('8½ cloves');
  await details('Garlic');
  await expect(row('Garlic').locator('.trip-source')).toHaveCount(3);
  await expect(row('Garlic')).toContainText(ziti.name);
  await expect(row('Garlic')).toContainText(meat.name);
  await row('Garlic').getByLabel('Available (clove)').fill('1.5');
  await row('Garlic').getByRole('button', { name: 'Apply changes' }).click();
  await expect(amount('Garlic')).toHaveText('7 cloves');
  await row('Garlic').getByLabel('Buy instead (clove)').fill('9');
  await row('Garlic').getByRole('button', { name: 'Apply changes' }).click();
  await expect(amount('Garlic')).toHaveText('9 cloves');
  await page.screenshot({ path: '.qa/trips/desktop.png' });
  await add('Milk', '1', 'cup');
  await expect(amount('Milk')).toHaveText('1⅜ cups');
  await details('Milk');
  await expect(row('Milk')).toContainText('Additional 1 cup');
  await expect(row('Milk')).toContainText('Recipes ⅜ cup');
  await check('Garlic').click();
  await expect(check('Garlic')).toBeChecked();
  await page.goto(base + '#/recipe/' + ziti.id + '/overview');
  await button('Decrease servings').click();
  await expect(page.getByLabel('Recipe servings')).toHaveValue('11');
  await button('Increase servings').click();
  await expect(page.getByLabel('Recipe servings')).toHaveValue('12');
  await page.goto(shopping);
  await expect(check('Garlic')).not.toBeChecked();
  await expect(amount('Garlic')).toHaveText('8½ cloves');
  await expect(row('Garlic')).toContainText('Review');
  await details('Garlic');
  await button('Restore suggestion').click();
  await expect(row('Garlic')).not.toContainText('Review');
  await details('Garlic');
  await page.reload();

  for (const width of [320, 344, 390, 600, 768, 884, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(row('Garlic')).toBeVisible();
    await fits('groceries ' + width);
    await page.screenshot({ path: '.qa/trips/list-' + width + '.png' });
    const box = await check('Garlic').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
  }
  await page.setViewportSize({ width: 344, height: 780 });
  await page.reload();
  await add('Paper towels', '2', 'rolls', 'Other', true);
  await add('Herbal tea', 'one or two boxes');
  await add('Dish soap');
  await details('Herbal tea');
  await expect(row('Herbal tea').getByRole('spinbutton')).toHaveCount(0);
  await row('Herbal tea').getByLabel('I have enough at home').check();
  await button('Apply changes').click();
  await expect(page.getByRole('region', { name: 'Set aside' })).toContainText('Herbal tea');
  await details('Paper towels');
  await row('Paper towels').getByRole('combobox', { name: 'Department' }).selectOption('Household supplies');
  await button('Apply changes').click();
  await expect(page.getByRole('region', { name: 'Household supplies' })).toContainText('Paper towels');
  await page.getByLabel('Filter by department').selectOption('Household supplies');
  await expect(row('Garlic')).toHaveCount(0);
  const search = page.getByRole('searchbox');
  await search.fill('PAPER');
  await expect(row('Dish soap')).toHaveCount(0);
  await details('Paper towels');
  await button('Increase Paper towels quantity').tap();
  await expect(amount('Paper towels')).toHaveText('3 rolls');
  await fits('expanded quantity');
  await page.screenshot({ path: '.qa/trips/expanded.png' });
  await button('Edit Paper towels').click();
  await expect(page.getByRole('dialog').getByLabel('Department')).toHaveValue('Household supplies');
  await page.getByRole('dialog').getByLabel('Quantity or description').fill('4');
  await button('Save grocery').click();
  await expect(amount('Paper towels')).toHaveText('4 rolls');
  await row('Paper towels').locator('.shopping-item').tap();
  await expect(check('Paper towels')).toBeChecked();
  await button('Undo').tap();
  await expect(check('Paper towels')).not.toBeChecked();
  await check('Paper towels').tap();
  await expect(check('Paper towels')).toBeChecked();
  await button('Copy list').click();
  const text = await page.getByLabel('Shopping list text').inputValue();
  assert.match(text, /8½ cloves Garlic/);
  assert.doesNotMatch(text, /Paper towels|Herbal tea/);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('.trip-print').textContent(), text);
  await page.emulateMedia({ media: 'screen' });
  await page.reload();
  await expect(check('Paper towels')).toBeChecked();
  await expect(amount('Paper towels')).toHaveText('4 rolls');
  await openPlan();
  page.once('dialog', d => d.accept());
  await button('Remove ' + meat.name + ' from shopping list').tap();
  await expect(amount('Milk')).toHaveText('1 cup');
  await expect(amount('Garlic')).toHaveText('6 cloves');
  await expect(check('Paper towels')).toBeChecked();
  await details('Dish soap');
  page.once('dialog', d => d.accept());
  await button('Remove Dish soap addition').click();
  await expect(row('Dish soap')).toHaveCount(0);
  assert.deepEqual((await readLibrary(page)).recipes, before.recipes);

  // Persisted selections stay pinned through a same-ID import until explicitly refreshed.
  await page.goto(base + '#/settings');
  const changed = structuredClone(ziti);
  changed.ingredients.find(i => i.name === 'Garlic').quantity = 5;
  await page.getByLabel('Import recipe JSON file').setInputFiles({name:'changed.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(changed))});
  await page.getByRole('radio',{name:/Replace matching/}).check();
  const preview = page.getByRole('region',{name:'Review recipe import'});
  await preview.getByRole('button',{name:'Import recipes'}).click();
  await expect(preview).toHaveCount(0);
  await page.goto(shopping);
  await expect(amount('Garlic')).toHaveText('6 cloves');
  await openPlan();
  page.once('dialog', d => d.accept());
  await button('Use current ingredients').tap();
  await expect(amount('Garlic')).toHaveText('10 cloves');
  const old = await trip();
  const sibling = await context.newPage();
  await sibling.goto(shopping);
  await sibling.getByRole('button', { name: 'Details for Milk' }).click();
  await sibling.getByRole('button', { name: 'Edit Milk' }).click();
  await sibling.getByLabel('Quantity or description').fill('8');
  await details('Milk');
  await button('Increase Milk quantity').click();
  await expect(amount('Milk')).toHaveText('2 cups');
  await sibling.getByRole('button', { name: 'Save grocery' }).click();
  await expect(sibling.getByRole('dialog')).toContainText('changed');
  await sibling.close();
  await button('Trip options').click();
  page.once('dialog', d => d.dismiss());
  await button('Start new trip').click();
  assert.equal((await trip()).tripId, old.tripId);
  page.once('dialog', d => d.accept());
  await button('Start new trip').click();
  await expect(page.locator('.shopping-empty')).toBeVisible();
  assert.notEqual((await trip()).tripId, old.tripId);
  await page.reload();
  await openPlan();
  await button('Add staple Paper towels').click();
  await expect(amount('Paper towels')).toHaveText('2 rolls');
  assert.equal((await readLibrary(page)).staples[0].quantity, 2);
  assert.equal((await readLibrary(page)).recipes.length, before.recipes.length);
  assert.deepEqual(errors, []);
  console.log('PASS trip planning, per-source demand, purchase overrides, offline-safe progress, search, department correction, touch, copy/print, stale drafts, staples and lifecycle at 320–1280px.');
} finally { await browser.close(); }
