// Run after building both current repositories. Optionally pass a frozen
// Countertop dist directory. Both historical builds run under an ignored
// temporary directory, without switching Git revisions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { launchBrowser } from './browser-local.mjs';
import { readLibrary } from './browser-storage.mjs';
import { openDatabase, migrate } from '../../personal-sync-service/dist/src/db/database.js';
import { bootstrapOwner } from '../../personal-sync-service/dist/src/auth/auth.js';
import { createApp } from '../../personal-sync-service/dist/src/http/app.js';
import { configFromEnv } from '../../personal-sync-service/dist/src/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const pss = resolve(root, '../personal-sync-service');
const express = createRequire(join(pss, 'package.json'))('express');
const appVersion = '6c667e0b72c726c76a9e5c925ca145bf6178a06f';
const serviceVersion = '22e507442c744a1f0df7de519049482118bf8cc2';
const current = resolve(process.argv[2] ?? join(root, 'dist'));
const release = JSON.parse(await readFile(join(current, 'release.json'), 'utf8'));
assert.equal(release.base, '/apps/recipes/');
await mkdir(join(root, '.dev'), { recursive: true });
const dev = await realpath(join(root, '.dev'));
const scratch = await mkdtemp(join(dev, 'trip-versions-'));
const serviceLink = join(scratch, 'service/node_modules');
const dbPath = join(scratch, 'disposable.sqlite');
const password = randomUUID();
const servers = [], errors = [];
let linked = false, browser, db;

async function archive(name, repo, revision, files) {
  const dir = join(scratch, name), tar = dir + '.tar';
  await mkdir(dir);
  execFileSync('git', ['-c', 'safe.directory=' + resolve(repo).replaceAll('\\', '/'),
    'archive', '--format=tar', '--output=' + tar, revision, '--', ...files], { cwd: repo });
  execFileSync('tar', ['-xf', tar, '-C', dir]);
  return dir;
}
async function previousVersions() {
  const client = await archive('client', root, appVersion,
    ['package.json', 'index.html', 'vite.config.ts', 'tsconfig.app.json', 'tsconfig.json', 'src', 'public', 'scripts/cache-app.mjs']);
  const service = await archive('service', pss, serviceVersion,
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', 'src', 'scripts/copy-migrations.mjs']);
  // Countertop already finds its installed dependencies through the parent
  // directory. The service needs its own TypeScript, SQLite and HTTP modules.
  await symlink(join(pss, 'node_modules'), serviceLink, process.platform === 'win32' ? 'junction' : 'dir');
  linked = true;
  execFileSync(process.execPath, [join(serviceLink, 'typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: service, stdio: 'inherit' });
  execFileSync(process.execPath, ['scripts/copy-migrations.mjs'], { cwd: service });
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: client, env: { ...process.env, GITHUB_SHA: appVersion },
  });
  execFileSync(process.execPath, ['scripts/cache-app.mjs'], { cwd: client });
  const previous = join(client, 'dist');
  const before = JSON.parse(await readFile(join(previous, 'release.json'), 'utf8'));
  assert.equal(before.commit, appVersion);
  assert.notEqual(before.files['sw.js'], release.files['sw.js'], 'Build the new Countertop client first');
  const { createApp: previousApp } = await import(pathToFileURL(join(service, 'dist/src/http/app.js')));
  console.log('Compiled previous Countertop', appVersion, 'and PSS', serviceVersion);
  return { previous, previousApp };
}

// Separate loopback origins let two signed-in profiles receive different
// bundles while using the same disposable cookbook and real HTTP exchange.
async function device(dist, service, width) {
  const app = express(), server = createServer(app);
  servers.push(server);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const base = origin + '/apps/recipes/';
  const config = configFromEnv({ NODE_ENV: 'test', PUBLIC_ORIGIN: origin, DATABASE_PATH: dbPath });
  const serve = dir => express.static(dir, { etag: false, lastModified: false, maxAge: 0 });
  let assets = serve(dist), api = service(db, config, () => {});
  app.use('/apps/recipes', (req, res, next) => assets(req, res, next));
  app.use((req, res, next) => api(req, res, next));
  const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const auth = await context.request.post(origin + '/api/v1/auth/household-login', { data: { password }, headers: { Origin: origin } });
  assert.equal(auth.status(), 200);
  const page = await context.newPage();
  const capabilities = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().endsWith('/apps/recipes/capabilities')) capabilities.push(response.status());
  });
  page.on('request', request => {
    if (request.url().endsWith('/apps/recipes/exchange')) writes.push(...request.postDataJSON().changes);
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const goto = path => page.goto(base + '#/' + path);
  const state = () => readLibrary(page);
  await goto('shopping');
  await expect(page.locator('.sync-header')).toContainText('Synced', { timeout: 15000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  return {
    context, page, goto, button, state, capabilities, writes,
    row: name => page.locator('.shopping-item').filter({ hasText: name }),
    setService: factory => { api = factory(db, config, () => {}); },
    upgrade: () => { assets = serve(current); },
    sync: async () => {
      const response = page.waitForResponse(r => r.url().endsWith('/apps/recipes/exchange'));
      await button('Sync').click();
      assert.equal((await response).status(), 200);
    },
    add: async name => {
      await button('Add grocery').click();
      await page.getByLabel('Grocery name').fill(name);
      await button('Add item').click();
      await expect(page.locator('.shopping-item').filter({ hasText: name })).toBeVisible();
    },
  };
}

const tripKind = 'shopping-trip', key = tripKind + ':active';
const record = (kind, id) => db.prepare("SELECT revision, payload FROM records WHERE app_id='recipes' AND kind=? AND id=?").get(kind, id);
const trip = () => record(tripKind, 'active');
const first = { ...JSON.parse(await readFile(join(root, 'src/data/recipes/spinach-mushroom-baked-ziti.json'), 'utf8')),
  id: 'compatibility-supper', name: 'Compatibility supper' };
const second = { ...first, id: 'after-trip', name: 'After-trip supper' };
async function importRecipe(d, recipe) {
  await d.goto('settings');
  await d.page.getByLabel('Import recipe JSON file').setInputFiles({
    name: 'recipe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recipe)),
  });
  await d.page.getByRole('region', { name: 'Review recipe import' }).getByRole('button', { name: 'Import recipes' }).click();
  await expect.poll(() => record('recipe', recipe.id)?.revision, { timeout: 15000 }).toBe(1);
  assert.deepEqual(JSON.parse(record('recipe', recipe.id).payload), recipe);
}
async function remind(d, text) {
  await d.goto('recipe/' + first.id + '/overview');
  await d.button('Add note').click();
  await d.page.getByLabel('Your reminder').fill(text);
  await d.button('Save note').click();
  await expect(d.page.locator('.shopping-note-text')).toHaveText(text);
}

try {
  const { previous, previousApp } = await previousVersions();
  db = openDatabase(dbPath);
  migrate(db);
  await bootstrapOwner(db, 'fixture', password);
  browser = await launchBrowser();
  const pc = await device(current, previousApp, 1280);
  await importRecipe(pc, first);
  await remind(pc, 'Only on desktop');
  await pc.goto('shopping');
  await pc.add('Tea');
  await pc.row('Tea').click();
  await expect(pc.row('Tea').locator('input')).toBeChecked();
  await pc.sync();
  await pc.button('Trip options').click();
  await expect(pc.button('Share trip')).toHaveCount(0);
  assert.equal(pc.capabilities.at(-1), 404);
  assert.ok(pc.writes.every(op => op.kind === 'recipe'));
  assert.equal(trip(), undefined);
  console.log('PASS current client with previous PSS. Real 404, private shopping available, recipe sent, no trip or reminder sent.');

  const phone = await device(previous, createApp, 360);
  const before = await phone.state();
  assert.deepEqual(before.scope, (await pc.state()).scope);
  assert.deepEqual(before.recipes.find(r => r.id === first.id), first);
  assert.equal(before.localTrip, undefined);
  assert.equal(before.privateNotes[first.id], undefined);
  await remind(phone, 'Only on phone');
  await phone.button('Add to shopping list').click();
  await expect(phone.button('Shopping list updated')).toBeVisible();
  await phone.goto('shopping');
  await phone.button('More servings of ' + first.name).click();
  await phone.row('Olive oil').click();
  await phone.button('Clear purchased').click();
  await phone.row('Cremini mushrooms').click();
  await expect(phone.row('Cremini mushrooms').locator('input')).toBeChecked();
  await expect(phone.row('Olive oil')).toHaveCount(0);
  assert.equal(trip(), undefined);
  assert.deepEqual((await phone.state()).reviews, {});
  console.log('PASS previous client with current PSS before sharing. Same Space, recipe downloaded, private selections and checks retained.');

  pc.setService(createApp);
  await pc.sync();
  await expect(pc.button('Share trip')).toBeVisible();
  pc.page.once('dialog', dialog => dialog.accept());
  await pc.button('Share trip').click();
  await expect.poll(() => trip()?.revision).toBe(1);
  const original = trip();
  await phone.sync();
  await expect.poll(async () => (await phone.state()).reviews[key]?.remote.value).toEqual(JSON.parse(original.payload));
  await phone.goto('settings/sync');
  const comparison = phone.page.locator('.sync-comparison');
  await expect(comparison).toContainText('Unsupported record format');
  await expect(comparison.getByRole('button')).toHaveCount(1);
  const download = phone.page.waitForEvent('download');
  await phone.button('Export both copies').click();
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.deepEqual(exported.remote.value, JSON.parse(original.payload));
  assert.equal(exported.local, null);
  await importRecipe(phone, second);
  await pc.sync();
  await expect.poll(async () => (await pc.state()).recipes.find(r => r.id === second.id)).toEqual(second);
  assert.deepEqual(trip(), original);
  assert.ok(phone.writes.every(op => op.kind === 'recipe'));
  console.log('PASS previous client after sharing. Export-only unsupported review retained, subsequent recipe exchange works, shared document unchanged.');

  await phone.goto('shopping');
  const prior = await phone.state();
  assert.deepEqual(prior.reviews[key].remote, prior.remote[key]);
  phone.upgrade();
  await phone.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(phone.button('Reload to update')).toBeEnabled({ timeout: 15000 });
  await phone.button('Reload to update').click();
  await expect(phone.button('Trip options')).toBeVisible({ timeout: 30000 });
  const migrated = await phone.state();
  assert.equal(migrated.device, prior.device);
  assert.deepEqual(migrated.scope, prior.scope);
  assert.deepEqual(migrated.recipes, prior.recipes);
  assert.deepEqual(migrated.privateNotes, { [first.id]: 'Only on phone' });
  assert.equal(migrated.localTrip.selections[0].recipeId, first.id);
  assert.equal(migrated.localTrip.selections[0].servings, first.servings + 1);
  assert.equal(migrated.localTrip.marks.filter(m => m.purchased).length, 2);
  assert.equal(migrated.localTrip.marks.filter(m => m.hidden).length, 1);
  await expect(phone.row('Cremini mushrooms').locator('input')).toBeChecked();
  await expect(phone.row('Olive oil')).toHaveCount(0);
  assert.equal(migrated.usingShared, false);
  // The old cursor already consumed this record. The upgrade must recognize
  // the cached, valid trip even if the next exchange returns no changes.
  assert.equal(migrated.reviews[key], undefined, 'Previous unsupported review still blocks a valid household trip');
  assert.deepEqual(migrated.sharedTrip, JSON.parse(original.payload));
  await expect(phone.button('Open household trip')).toBeVisible();
  await phone.button('Open household trip').click();
  await expect(phone.row('Tea').locator('input')).toBeChecked();
  await phone.page.reload();
  await expect(phone.row('Tea').locator('input')).toBeChecked();
  assert.deepEqual((await phone.state()).localTrip, migrated.localTrip);
  assert.deepEqual((await phone.state()).sharedTrip, JSON.parse(original.payload));
  assert.deepEqual(trip(), original);
  assert.ok(phone.writes.every(op => op.kind === 'recipe'));
  console.log('PASS same-profile worker upgrade. Local recipe, servings, checks, hidden item and reminder retained. Household trip opens separately without uploads.');

  // Roll back just one service instance while this device has unsent work.
  await phone.context.setOffline(true);
  await phone.add('Paper towels');
  const queued = (await phone.state()).pending.find(op => op.kind === tripKind);
  assert.ok(queued?.operation);
  phone.setService(previousApp);
  await phone.context.setOffline(false);
  await expect.poll(() => phone.capabilities.at(-1)).toBe(404);
  await phone.sync();
  assert.deepEqual((await phone.state()).pending.find(op => op.kind === tripKind), queued);
  assert.ok(!phone.writes.some(op => op.kind === tripKind));
  assert.deepEqual(trip(), original);
  phone.setService(createApp);
  await phone.sync();
  await expect.poll(() => trip()?.revision).toBe(2);
  assert.equal(phone.writes.find(op => op.kind === tripKind).operationId, queued.id);
  assert.ok(JSON.parse(trip().payload).manual.some(m => m.name === 'Paper towels'));
  assert.equal(record('shopping-note', first.id), undefined);
  assert.deepEqual(errors, []);
  console.log('PASS previous PSS holds queued trip edits locally. Current PSS accepts the original operation after restoration.');
} finally {
  await browser?.close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
  db?.close();
  if (linked) await unlink(serviceLink);
  assert.equal(dirname(await realpath(scratch)), dev);
  await rm(scratch, { recursive: true, force: true });
}
