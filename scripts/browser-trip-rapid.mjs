import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { launchBrowser, localURL } from './browser-local.mjs';
import { readLibrary } from './browser-storage.mjs';

const base = localURL(5173);
const shopping = base + '#/shopping';
const browser = await launchBrowser();

// A second connection holds a real conflicting transaction until every tap
// has landed. No application timer, mocked success or machine-speed cutoff.
async function delayed(page, interact) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('countertop-personal-sync');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('library', 'readwrite');
      const store = tx.objectStore('library');
      tx.oncomplete = () => db.close();
      tx.onabort = () => reject(tx.error);
      window.holdWrite = true;
      function hold() {
        resolve();
        if (window.holdWrite) store.get('delay').onsuccess = hold;
      }
      store.get('delay').onsuccess = hold;
    };
  }));
  try { await interact(); }
  finally { await page.evaluate(() => { window.holdWrite = false; }); }
}

async function abortNextSave(page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const result = put.apply(this, args);
      if (this.name === 'library' && args[1] === 'current') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return result;
    };
  });
}

try {
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  const button = name => page.getByRole('button', { name, exact: true });
  const row = (name, p = page) => p.locator('.shopping-category li').filter({
    has: p.locator('.shopping-item-name').and(p.getByText(name, { exact: true })),
  });
  const check = (name, p) => row(name, p).locator('.shopping-item input');
  const alert = page.locator('.trip-alert');
  const trip = async () => (await readLibrary(page)).localTrip;
  const tap = locator => locator.evaluate(element => element.click());
  const steps = async (...names) => { for (const name of names) await tap(button(name)); };

  await page.goto(shopping);
  await button('Add grocery').waitFor();
  const [recipe, other] = (await readLibrary(page)).recipes;
  await page.getByLabel('Add a recipe').selectOption(recipe.id);
  const servings = page.getByLabel(recipe.name + ' servings');
  await expect(servings).toHaveText(String(recipe.servings));
  await page.getByLabel('Add a recipe').selectOption(other.id);
  const otherServings = page.getByLabel(other.name + ' servings');
  await expect(otherServings).toHaveText(String(other.servings));
  for (const name of ['Napkins', 'Scrub pads', 'Foil', 'Dishcloths']) {
    await button('Add grocery').click();
    await page.getByLabel('Grocery name').fill(name);
    await page.getByLabel('Quantity or description').fill('4');
    await button('Add item').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  await delayed(page, async () => {
    for (const name of ['Napkins', 'Scrub pads', 'Foil', 'Napkins', 'Foil', 'Foil']) await check(name).click();
    await expect(check('Napkins')).not.toBeChecked();
    await expect(check('Foil')).not.toBeChecked();
    await expect(page.getByText(/^Purchased Foil/)).toHaveCount(0);
  });
  await expect.poll(async () => (await trip()).marks.filter(m => m.purchased).length).toBe(2);
  await expect(check('Napkins')).not.toBeChecked();
  await expect(check('Scrub pads')).toBeChecked();
  await expect(check('Foil')).toBeChecked();
  await expect(page.locator('.trip-undo')).toContainText('Purchased Foil');
  await expect(alert).toHaveCount(0);
  await button('Undo').click();
  await expect(check('Foil')).not.toBeChecked();

  await button('Details for Napkins').click();
  const plus = 'Increase Napkins quantity', minus = 'Decrease Napkins quantity';
  const more = 'More servings of ' + recipe.name, fewer = 'Fewer servings of ' + recipe.name;
  await delayed(page, async () => {
    // Both recipes contribute to Garlic.
    await steps(plus, plus, minus, plus, more, 'More servings of ' + other.name, more, fewer, more);
    await check('Dishcloths').click();
    await expect(servings).toHaveText(String(recipe.servings));
  });
  await expect(check('Dishcloths')).toBeChecked();
  await expect(servings).toHaveText(String(recipe.servings + 2));
  await expect(otherServings).toHaveText(String(other.servings + 1));
  assert.equal((await trip()).manual.find(item => item.name === 'Napkins').quantity, 6);
  await expect(alert).toHaveCount(0);

  await page.goto(base + '#/recipe/' + recipe.id + '/overview');
  const input = page.getByLabel('Recipe servings');
  const inc = 'Increase servings', dec = 'Decrease servings';
  await expect(input).toHaveValue(String(recipe.servings + 2));
  await delayed(page, () => steps(inc, inc, inc, dec));
  await expect(input).toHaveValue(String(recipe.servings + 4));
  await expect.poll(async () => (await trip()).selections[0].servings).toBe(recipe.servings + 4);
  const preference = () => page.evaluate(() => localStorage.getItem('countertop:v1:servings'));
  await expect.poll(async () => JSON.parse(await preference())?.value[recipe.id]).toBe(recipe.servings + 4);
  await delayed(page, async () => {
    await input.selectText();
    await input.pressSequentially('23');
    await steps(inc, inc, dec);
    await expect(page.locator('.servings-control')).toHaveAttribute('aria-busy', 'true');
  });
  await expect(page.locator('.servings-control')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(async () => JSON.parse(await preference())?.value[recipe.id]).toBe(24);
  await expect(input).toHaveValue('24');
  const saved = await preference();
  await abortNextSave(page);
  await button(inc).click();
  await expect(page.locator('.storage-warning')).toBeVisible();
  assert.equal(await preference(), saved);
  await expect(input).toHaveValue('24');
  assert.equal((await trip()).selections[0].servings, 24);

  await page.goto(shopping);
  await page.reload();
  await expect(servings).toHaveText('24');
  await abortNextSave(page);
  await delayed(page, async () => {
    await check('Napkins').click();
    await check('Foil').click();
  });
  await expect(alert).toBeVisible();
  await expect(check('Foil')).toBeChecked();
  await expect(check('Napkins')).not.toBeChecked();
  await expect(page.locator('.trip-undo')).toContainText('Purchased Foil');

  // Both tabs see an unchecked row. A stale toggle cannot undo the peer's
  // purchase. A different grocery must still save on top of that revision.
  await page.reload();
  const peer = await context.newPage();
  await peer.goto(shopping);
  await check('Napkins', peer).waitFor();
  await delayed(page, async () => {
    await check('Napkins', peer).click();
    await check('Napkins').click();
    await check('Scrub pads').click();
  });
  await expect(alert).toContainText(/changed/);
  await expect(check('Napkins')).toBeChecked();
  await expect(check('Scrub pads')).not.toBeChecked();
  await page.reload();
  await expect(check('Napkins')).toBeChecked();
  await expect(check('Scrub pads')).not.toBeChecked();
  assert.deepEqual(errors, []);
  console.log('Delayed grocery checks, repeated taps, serving and grocery steps, aborted saves and competing tabs passed.');
} finally { await browser.close(); }
