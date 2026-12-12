import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { launchBrowser, localURL } from './browser-local.mjs';
import { readLibrary } from './browser-storage.mjs';

const base = localURL(5173);
const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const shopping = base + '#/shopping';
  const settings = base + '#/settings/sync';
  const prefix = 'countertop:v1:';
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(base);
  await expect(page.locator('.recipe-card')).toHaveCount(3);
  const current = await readLibrary(page);
  const recipe = current.recipes[0];
  const plan = [{ recipeId: recipe.id, servings: 6 }];
  const milk = JSON.stringify([JSON.stringify(['milk','cup','number','']), 0.375, 'Milk', false, []]);
  const checks = { checked: [milk], hidden: [milk] };
  const privateNotes = { [recipe.id]: 'Old personal note' };
  const old = { ...current, privateNotes, paused: true };
  const generation = () => page.evaluate(prefix => localStorage.getItem(prefix + 'library-generation'), prefix);
  const oldGeneration = await generation();
  for (const key of ['localTrip', 'sharedTrip', 'usingShared', 'staples', 'restoredTrips']) delete old[key];
  old.scope = { appId: 'recipes', owner: randomUUID(), spaceId: randomUUID() };
  old.pending = [{ device: old.device, id: randomUUID(), scope: old.scope, kind: 'recipe', recordId: recipe.id, value: recipe }];
  await page.evaluate(({ old, plan, checks, prefix }) => new Promise((resolve, reject) => {
    const store = (k, value) => localStorage.setItem(prefix + k, JSON.stringify({ version: 1, value }));
    store('shopping-plan', [...plan, { recipeId: 'lost-recipe', servings: 1 }]);
    store('shopping-checklist', { ...checks, checked: [...checks.checked, 'unmatched'] });
    store('favorites', [plan[0].recipeId]);
    store('ingredients:' + plan[0].recipeId, [old.recipes[0].ingredients[0].id]);
    const open = indexedDB.open('countertop-personal-sync');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(old, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { old, plan, checks, prefix });
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.name === 'library' && key === 'current' && value.localTrip && !sessionStorage.getItem('interrupted')) {
        sessionStorage.setItem('interrupted', 'yes');
        this.transaction.abort();
        throw new Error('Interrupted trip upgrade');
      }
      return put.call(this, value, key);
    };
  });
  await page.reload();
  await expect(page.getByText('Interrupted trip upgrade', { exact: true })).toBeVisible();
  assert.deepEqual(await readLibrary(page), old);
  await page.reload();
  await expect(page.locator('.storage-warning')).toContainText('missing or repeated');
  await expect(page.locator('.storage-warning')).toContainText('unmatched');
  const migrated = await readLibrary(page);
  const newGeneration = await generation();
  assert.notEqual(newGeneration, oldGeneration);
  assert.equal(migrated.localTrip.selections[0].servings, 6);
  assert.equal(migrated.localTrip.marks.length, 1);
  assert.equal(migrated.localTrip.marks[0].hidden, true);
  assert.equal(migrated.localTrip.marks[0].purchased, true);
  assert.equal(migrated.sharedTrip, null);
  assert.equal(migrated.usingShared, false);
  for (const key of ['pending','privateNotes','scope','recipes','device','paused']) assert.deepEqual(migrated[key], old[key]);
  await page.goto(shopping);
  await button('Reset checklist').click();
  await expect(page.locator('.shopping-hidden-note')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.shopping-category').first()).toBeVisible();
  assert.equal((await readLibrary(page)).localTrip.tripId, migrated.localTrip.tripId);
  assert.equal(await generation(), newGeneration);
  assert.deepEqual((await readLibrary(page)).localTrip.marks, []);
  await page.goto(settings);
  const recovery = page.waitForEvent('download');
  await button('Download recovery copies').click();
  const raw = JSON.parse(await readFile(await (await recovery).path(), 'utf8'));
  const copies = raw.copies.filter(copy => copy.reason === 'Before shopping trip migration');
  assert.equal(copies.length, 1);
  assert.deepEqual(copies[0].state, old);
  assert.ok(Object.fromEntries(copies[0].entries)[prefix + 'shopping-checklist'].includes('unmatched'));

  async function restore(backup) {
    await page.getByLabel('Restore full cookbook backup file').setInputFiles({
      name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    await page.getByLabel('Replace my current cookbook and progress').check();
    const id = (await readLibrary(page)).restoreId;
    await button('Restore this backup').click();
    await expect.poll(async () => (await readLibrary(page)).restoreId).not.toBe(id);
    await expect(page.getByText(/Full cookbook restored/)).toBeVisible();
  }
  const legacy = {
    format: 'countertop-backup', version: 1, createdAt: new Date().toISOString(),
    state: { recipes: [recipe], favorites: [recipe.id], shoppingNotes: privateNotes, shoppingPlan: plan,
      shoppingChecklist: checks, theme: 'dark', dinnerTiming: null, servings: {}, sessions: {}, ingredientChecks: {} },
  };
  await restore(legacy);
  const restored = await readLibrary(page);
  assert.deepEqual(restored.localTrip.marks, migrated.localTrip.marks);
  assert.deepEqual(restored.pending, old.pending);
  const soap = { id: randomUUID(), name: 'Soap', quantity: 2, department: 'Household supplies' };
  const copy = { tripId: randomUUID(), selections: [], marks: [], manual: [soap] };
  const trips = { local: restored.localTrip, copies: [copy], staples: [{ ...soap, id: randomUUID() }] };
  await restore({ ...legacy, version: 2, state: { ...legacy.state, shoppingPlan: [], shoppingChecklist: { checked: [], hidden: [] }, trips } });
  await page.goto(shopping);
  await button('Trip options').click();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: /Open private backup copy/ }).click();
  await expect(page.locator('.shopping-item')).toHaveCount(1);
  await expect(page.locator('.shopping-item')).toContainText('Soap');
  const state = await readLibrary(page);
  assert.equal(state.sharedTrip, null);
  assert.equal(state.usingShared, false);
  assert.deepEqual(state.pending, old.pending);
  assert.deepEqual(state.staples, trips.staples);
  assert.deepEqual(state.restoredTrips, [restored.localTrip]);
  assert.deepEqual(state.privateNotes, privateNotes);
  console.log('PASS interrupted IndexedDB upgrade, exact and stale keys, raw recovery, idempotent reload, v1/v2 restores, private trip copies and pending work.');
} finally { await browser.close(); }
