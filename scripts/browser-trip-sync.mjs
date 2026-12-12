import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { readLibrary } from './browser-storage.mjs';
import { verifyIncomingTimingChange } from './browser-trip-timing.mjs';

// Reuse the two independent logins, packaged PWA and disposable SQLite service
// from browser-sync. All mutations go through Countertop's visible controls.
export async function exerciseTripSharing({ pc, phone, base, recipe, button, idle, manual, importRecipes, record, exchanges }) {
  const desktop = pc.page, mobile = phone.page;
  const kind = 'shopping-trip', key = 'shopping-trip:active';
  const server = () => record(kind, 'active');
  const shared = () => JSON.parse(server().payload);
  const writes = () => exchanges.flatMap(e => e.request?.changes ?? []).filter(op => op.kind === kind);
  const item = (p, name) => p.locator('.shopping-item').filter({ hasText: name });
  const shopping = base + '#/shopping', settings = base + '#/settings/sync';
  const purchased = trip => trip.marks.filter(mark => mark.purchased).map(mark => mark.key).sort();
  const quantity = trip => trip.manual.find(m => m.name === 'Paper towels')?.quantity;
  async function add(p, name, staple = false) {
    await button(p, 'Add grocery').click();
    await p.getByLabel('Grocery name').fill(name);
    await p.getByLabel('Quantity or description').fill('1');
    if (staple) await p.getByLabel('Save as a private staple').check();
    await button(p, 'Add item').click();
    await expect(item(p, name)).toBeVisible();
  }
  async function choose(p, label, accept) {
    const [message] = await Promise.all([
      p.waitForEvent('dialog').then(async dialog => {
        if (accept) await dialog.accept(); else await dialog.dismiss();
        return dialog.message();
      }),
      button(p, label).click(),
    ]);
    return message;
  }
  async function review() {
    await expect.poll(async () => !!(await readLibrary(mobile)).reviews[key], { timeout: 15000 }).toBe(true);
    await mobile.goto(settings);
    await expect(mobile.locator('.sync-comparison')).toContainText('Household trip');
    return (await readLibrary(mobile)).reviews[key];
  }

  await desktop.goto(base + '#/recipe/' + recipe.id + '/overview');
  await button(desktop, 'Add to shopping list').click();
  await expect(button(desktop, 'Shopping list updated')).toBeVisible();
  await desktop.goto(shopping);
  await add(desktop, 'Milk', true);
  await add(desktop, 'Eggs');
  const pasta = recipe.ingredients[0].name;
  await button(desktop, 'Details for ' + pasta).click();
  await desktop.getByLabel('Available (oz)').fill('3');
  await desktop.getByLabel('Buy instead (oz)').fill('16');
  await button(desktop, 'Apply changes').click();
  await expect(item(desktop, pasta)).toContainText('16 oz');
  const privateState = await readLibrary(desktop);
  assert.equal(privateState.staples.length, 1);
  assert.equal(privateState.privateNotes[recipe.id], 'Private brand');
  assert.equal(recipe.ingredients[0].marketHint, 'Saturday');

  // Only the discovery endpoint is simulated. Recipe exchange still uses
  // the compiled service, just as it would during an incremental rollout.
  const capabilityURL = '**/api/v1/apps/recipes/capabilities';
  let unsupported = 0;
  await desktop.route(capabilityURL, route => {
    unsupported++;
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  await manual(desktop);
  await expect.poll(() => unsupported).toBeGreaterThan(0);
  const legacy = { ...recipe, id: 'before-trip-support', name: 'Older service recipe' };
  await importRecipes(desktop, [legacy]);
  await expect.poll(() => record('recipe', legacy.id)?.revision, { timeout: 15000 }).toBe(1);
  await idle(desktop);
  await desktop.goto(shopping);
  await button(desktop, 'Trip options').click();
  await expect(desktop.getByRole('link', { name: 'Check sync settings' })).toBeVisible();
  await expect(button(desktop, 'Share trip')).toHaveCount(0);
  await desktop.unroute(capabilityURL);
  await manual(desktop);
  const consent = await choose(desktop, 'Share trip', false);
  assert.match(consent, /Household/);
  assert.match(consent, /private reminders/i);
  await manual(desktop);
  await idle(desktop);
  assert.equal(server(), undefined);
  assert.deepEqual(writes(), []);
  await choose(desktop, 'Share trip', true);
  await expect.poll(() => server()?.revision, { timeout: 15000 }).toBe(1);
  await idle(desktop);
  const initial = shared();
  assert.notEqual(initial.tripId, privateState.localTrip.tripId);
  assert.deepEqual(initial.manual.map(m => m.name), ['Milk', 'Eggs']);
  assert.equal(initial.selections[0].recipeId, recipe.id);
  assert.equal(initial.selections[0].servings, recipe.servings);
  assert.equal(initial.selections[0].ingredients.length, recipe.ingredients.length);
  assert.equal(initial.selections[0].ingredients[0].quantity, recipe.ingredients[0].quantity);

  await mobile.goto(shopping);
  await manual(mobile);
  await expect(button(mobile, 'Open household trip')).toBeVisible();
  const phoneState = await readLibrary(mobile);
  assert.deepEqual(phoneState.sharedTrip, initial);
  assert.deepEqual(phoneState.recipes.find(r => r.id === legacy.id), legacy);
  assert.equal(phoneState.usingShared, false);
  assert.deepEqual(phoneState.staples, []);
  assert.equal(phoneState.privateNotes[recipe.id], undefined);
  await button(mobile, 'Open household trip').click();
  await expect(item(mobile, 'Eggs')).toBeVisible();
  await expect(item(mobile, pasta)).toContainText('16 oz');
  assert.ok(initial.marks.some(mark => mark.available === 3 && mark.buy === 16));

  // Both devices start at revision 1. Reconnect in order to force a real
  // VERSION_CONFLICT, including a queued successor on the offline phone.
  await pc.context.setOffline(true);
  await phone.context.setOffline(true);
  await item(desktop, 'Milk').click();
  await item(mobile, 'Eggs').click();
  await add(desktop, 'Paper towels');
  await add(mobile, 'Dish soap');
  const left = await readLibrary(desktop), right = await readLibrary(mobile);
  const checks = [...purchased(left.sharedTrip), ...purchased(right.sharedTrip)].sort();
  assert.equal(new Set(checks).size, 2);
  const queued = right.pending.find(p => p.kind === kind);
  assert.equal(queued.operation.baseServerVersion, '1');
  await mobile.reload();
  await expect(item(mobile, 'Dish soap')).toBeVisible();
  assert.deepEqual((await readLibrary(mobile)).pending, right.pending);
  await pc.context.setOffline(false);
  await idle(desktop);
  assert.deepEqual(purchased(shared()), purchased(left.sharedTrip));
  await phone.context.setOffline(false);
  await idle(mobile);
  assert.ok(exchanges.some(e => e.result.conflicts?.some(c => c.operationId === queued.id)));
  const merged = shared();
  assert.deepEqual(purchased(merged), checks);
  assert.deepEqual(merged.manual.map(m => m.name).sort(), ['Dish soap', 'Eggs', 'Milk', 'Paper towels']);
  await manual(desktop);
  await expect(item(desktop, 'Dish soap')).toBeVisible();
  for (const p of [desktop, mobile]) {
    assert.deepEqual((await readLibrary(p)).sharedTrip, merged);
    for (const name of ['Milk', 'Eggs']) await expect(item(p, name).locator('input')).toBeChecked();
  }

  // Two conflicting quantities must stop at review. Do not overwrite the PC.
  await phone.context.setOffline(true);
  for (const p of [desktop, mobile]) {
    await button(p, 'Details for Paper towels').click();
    await button(p, 'Increase Paper towels quantity').click();
    await expect.poll(async () => quantity((await readLibrary(p)).sharedTrip)).toBe(2);
  }
  await button(mobile, 'Increase Paper towels quantity').click();
  await expect.poll(async () => quantity((await readLibrary(mobile)).sharedTrip)).toBe(3);
  await idle(desktop);
  await phone.context.setOffline(false);
  const mismatch = await review();
  assert.equal(quantity(mismatch.local), 3);
  assert.equal(quantity(mismatch.remote.value), 2);
  assert.equal(quantity(shared()), 2);
  await button(mobile, 'Use shared version on this device').click();
  await idle(mobile);
  assert.deepEqual((await readLibrary(mobile)).sharedTrip, shared());

  // Unsubmitted controls belong to this phone. Other rows and non-overlapping
  // edits (even a move to a new department) must not wipe those controls.
  await mobile.goto(shopping);
  const row = (p, name) => p.locator('.shopping-category li').filter({ has: button(p, 'Details for ' + name) });
  const details = async (p, name) => {
    const toggle = button(p, 'Details for ' + name);
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    return row(p, name);
  };
  const paper = await details(mobile, 'Paper towels');
  await paper.getByLabel('Available').fill('0.5');
  await paper.getByLabel('Buy instead').fill('9');
  await paper.getByLabel('Department').selectOption('Other');
  const soap = await details(mobile, 'Dish soap');
  await soap.getByLabel('Available').fill('0.25');
  await soap.getByLabel('Buy instead').fill('7');
  const pastaRow = await details(mobile, pasta);
  await pastaRow.getByLabel('Department').selectOption('Bakery');
  await pc.context.setOffline(true);
  const desktopSoap = await details(desktop, 'Dish soap');
  await desktopSoap.getByLabel('Department').selectOption('Other');
  await button(desktopSoap, 'Apply changes').click();
  await expect(desktop.getByRole('region', { name: 'Other', exact: true })).toContainText('Dish soap');
  await add(desktop, 'Coffee');
  await pc.context.setOffline(false);
  await idle(desktop);
  await manual(mobile);
  await expect(item(mobile, 'Coffee')).toBeVisible();
  await expect(paper.getByLabel('Available')).toHaveValue('0.5');
  await expect(paper.getByLabel('Buy instead')).toHaveValue('9');
  await expect(paper.getByLabel('Department')).toHaveValue('Other');
  await expect(pastaRow.getByLabel('Department')).toHaveValue('Bakery');
  await expect(soap.getByLabel('Department')).toHaveValue('Other');
  await expect(soap.getByLabel('Available')).toHaveValue('0.25');
  await expect(soap.getByLabel('Buy instead')).toHaveValue('7');
  assert.deepEqual((await readLibrary(mobile)).sharedTrip, shared());
  await button(soap, 'Apply changes').click();
  await expect(soap.locator('.shopping-item-amount')).toHaveText('7');
  await idle(mobile);
  await manual(desktop);
  await expect(desktopSoap.locator('.shopping-item-amount')).toHaveText('7');
  assert.equal(shared().manual.find(m => m.name === 'Dish soap').department, 'Other');

  // The second pull changes demand, purchases one grocery, conflicts with
  // another department and removes a fourth grocery with an open draft.
  await soap.getByLabel('Buy instead').fill('8');
  const coffee = await details(mobile, 'Coffee');
  await coffee.getByLabel('Buy instead').fill('93');
  await pc.context.setOffline(true);
  await details(desktop, 'Paper towels');
  await button(desktop, 'Increase Paper towels quantity').click();
  await expect.poll(async () => quantity((await readLibrary(desktop)).sharedTrip)).toBe(3);
  await item(desktop, 'Dish soap').click();
  await expect(item(desktop, 'Dish soap').locator('input')).toBeChecked();
  const desktopPasta = await details(desktop, pasta);
  await desktopPasta.getByLabel('Department').selectOption('Produce');
  await button(desktopPasta, 'Apply changes').click();
  await expect(desktop.getByRole('region', { name: 'Produce', exact: true })).toContainText(pasta);
  await details(desktop, 'Coffee');
  await choose(desktop, 'Remove Coffee addition', true);
  await expect(item(desktop, 'Coffee')).toHaveCount(0);
  await pc.context.setOffline(false);
  await idle(desktop);
  await manual(mobile);
  await expect(paper.getByRole('alert')).toContainText('required amount changed');
  await expect(soap.getByRole('alert')).toContainText('purchased');
  await expect(pastaRow.getByRole('alert')).toContainText('department changed');
  const orphan = mobile.locator('.grocery-detail').filter({ hasText: 'Unsaved edits for Coffee' });
  await expect(orphan).toContainText('Buy 93');
  for (const changed of [paper, soap, pastaRow, orphan]) await expect(changed.locator('form')).toHaveCount(0);
  for (const discarded of [soap, pastaRow, orphan]) await button(discarded, 'Discard draft').click();
  await expect(soap.getByLabel('Buy instead')).toHaveValue('7');
  await expect(pastaRow.getByLabel('Department')).toHaveValue('Produce');
  await button(paper, 'Edit my draft').click();
  await expect(paper.getByLabel('Available')).toHaveValue('0.5');
  await expect(paper.getByLabel('Buy instead')).toHaveValue('9');
  assert.deepEqual((await readLibrary(mobile)).sharedTrip, shared());
  assert.ok(!writes().some(op => op.value?.marks.some(mark => mark.buy === 93 || mark.buy === 9)));
  await button(paper, 'Apply changes').click();
  await expect(paper.locator('.shopping-item-amount')).toHaveText('9');
  await idle(mobile);
  await manual(desktop);
  await expect(row(desktop, 'Paper towels').locator('.shopping-item-amount')).toHaveText('9');
  await expect(item(mobile, 'Dish soap').locator('input')).toBeChecked();
  assert.equal(quantity(shared()), 3);
  console.log('PASS incoming trip edits retain drafts and require review for conflicting or removed groceries');

  await verifyIncomingTimingChange({ desktop, mobile, base, recipe, button, idle, manual, importRecipes, shared });

  // A stale offline addition must survive for review without reviving a
  // finished trip. Accepting the tombstone must still leave a recovery copy.
  await mobile.goto(shopping);
  await phone.context.setOffline(true);
  await add(mobile, 'Forgotten tea');
  await button(desktop, 'Trip options').click();
  await choose(desktop, 'Finish household trip', true);
  await expect.poll(() => server()?.deleted, { timeout: 15000 }).toBe(1);
  await phone.context.setOffline(false);
  const finished = await review();
  assert.equal(finished.remote.deleted, true);
  assert.ok(finished.local.manual.some(m => m.name === 'Forgotten tea'));
  // A second open list must retain the unfinished amounts for reference,
  // even when the accepted deletion changes which trip is on screen.
  const openList = await phone.context.newPage();
  await openList.goto(shopping);
  const pendingRow = await details(openList, 'Paper towels');
  await pendingRow.getByLabel('Buy instead').fill('73');
  await button(mobile, 'Accept deletion on this device').click();
  await idle(mobile);
  const oldDraft = openList.locator('.grocery-detail').filter({ hasText: 'previous trip' });
  await expect(oldDraft).toContainText('Buy 73');
  await expect(oldDraft.locator('form')).toHaveCount(0);
  await button(oldDraft, 'Discard draft').click();
  await expect(oldDraft).toHaveCount(0);
  await openList.close();
  assert.equal(server().deleted, 1);
  const download = mobile.waitForEvent('download');
  await button(mobile, 'Download recovery copies').click();
  const recovery = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.ok(recovery.copies.some(copy => copy.state?.sharedTrip?.manual.some(m => m.name === 'Forgotten tea')));
  for (const [p, before] of [[desktop, privateState], [mobile, phoneState]]) {
    const after = await readLibrary(p);
    assert.equal(after.sharedTrip, null);
    assert.equal(after.usingShared, false);
    assert.deepEqual(after.localTrip, before.localTrip);
    assert.deepEqual(after.staples, before.staples);
    assert.deepEqual(after.privateNotes, before.privateNotes);
  }
  assert.ok(writes().every(op => op.recordId === 'active' && !op.resurrect));
  const wire = JSON.stringify(writes());
  assert.doesNotMatch(wire, /Private brand|Choose local cheese|marketHint|futureMetadata|staples|timers|privateNotes/);
  assert.ok(!wire.includes(privateState.staples[0].id));
  await desktop.goto(settings);
  console.log('PASS trip consent, private data isolation, offline PC and phone merge, quantity review, completion conflict and recovery');
}
