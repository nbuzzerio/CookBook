import { ApiError, SyncApi } from './api';
import { checkRelease, releaseStatus } from '../pwa/release';
import { discover } from './space';
import { applyPage, exchangeRequest, reconcile, resolveReview, shareNote, stageAgain, type Review } from './model';
import { same, spaceSchema, type Space } from './protocol';
import { RESTORE_JOURNAL_KEY } from '../storage/backup';
import { assertLibrary, change, hasProgress, notifySave, onPeerSave, refresh, snapshot, switchLibrary, syncLock } from './store';

const api = new SyncApi();
const sessionChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('household-session');
let info = { working: false, signedIn: false, signedOut: false, shoppingTrip: false, error: '', chooseSpace: false, spaces: [] as Space[], offline: !navigator.onLine };
const listeners = new Set<() => void>();
export const activity = () => info;
export const subscribeActivity = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function update(patch: Partial<typeof info> = {}) {
  info = { ...info, signedIn: !!api.session, signedOut: api.authState === 'signed-out', offline: !navigator.onLine, ...patch };
  if (!api.session || api.session.principalId !== snapshot()?.scope?.owner || info.offline || releaseStatus() !== 'current') info.shoppingTrip = false;
  listeners.forEach(fn => fn());
}
async function checkTripSupport() {
  try {
    const capabilities = await api.call('/apps/recipes/capabilities');
    update({ shoppingTrip: !!capabilities && typeof capabilities === 'object' && 'shoppingTrip' in capabilities && capabilities.shoppingTrip === 1 });
  } catch (error) {
    update({ shoppingTrip: false });
    // An older deployment has no capabilities endpoint. Keep existing
    // exchanges working while retaining any trip queue on the device.
    if (error instanceof ApiError && [401, 429].includes(error.status)) throw error;
  }
}
let active: Promise<void> | undefined;
type Wake = { force: boolean; checkSession: boolean };
let nextWake: Wake | undefined;
let scheduled: ReturnType<typeof setTimeout>;
function scheduleSave() {
  clearTimeout(scheduled);
  const s = snapshot();
  const retry = Math.max(s?.retryAt || 0, s?.rateLimitUntil || 0, authRetryAt);
  scheduled = setTimeout(() => void run(true), Math.max(180, retry - Date.now() + 25));
}
export function afterSave() { notifySave(); scheduleSave(); }
let authRetryAt = 0;
function message(error: unknown) {
  return error instanceof SyntaxError ? 'The sync service is unavailable at this address.' : error instanceof Error ? error.message : 'Could not reach the sync service.';
}
async function refreshDirectory(spaceId: string) {
  while (!snapshot().paused) {
    const cursor = snapshot().directoryCursor ?? null;
    try {
      const page = await api.directoryChanges(cursor);
      if (page.hasMore && page.cursor === cursor) throw new Error('The directory cursor did not advance.');
      await change(state => {
        for (const item of page.changes) {
          if (item.entityType !== 'space') continue;
          const space = spaceSchema.parse(item.value);
          if (space.id === spaceId) state.boundSpace = space;
        }
        state.directoryCursor = page.cursor;
        if (!page.hasMore) state.directoryChecked = Date.now();
      });
      if (!page.hasMore) return;
    } catch (err) {
      if (!cursor || !(err instanceof ApiError && err.code === 'CURSOR_RESET_REQUIRED')) throw err;
      await change(state => { state.directoryCursor = null; state.directoryChecked = 0; delete state.boundSpace; });
    }
  }
}
async function bind(space: Space, owner: string) {
  await change(s => {
    if (s.paused || s.scope) return;
    s.scope = { appId: 'recipes', spaceId: space.id, owner };
    s.boundSpace = space;
    stageAgain(s);
    s.initialConnection = true;
  }, 'Before connecting this cookbook');
  update({ chooseSpace: false });
}
function firstConnection(s: ReturnType<typeof snapshot>) {
  // Older in-progress initial connections predate the explicit phase marker.
  return s.initialConnection ?? (!s.restoreId && !s.pending.length && !Object.keys(s.remote).length && !Object.keys(s.reviews).length);
}
async function pass(force: boolean, checkSession: boolean) {
  if (!navigator.onLine) { update(); return; }
  await syncLock(async () => {
    let s = await refresh();
    if (!s || (s.rateLimitUntil ?? 0) > Date.now() || (!force && document.hidden) || (s.retryAt > Date.now() && !checkSession) || authRetryAt > Date.now()) return;
    if (localStorage.getItem(RESTORE_JOURNAL_KEY) !== null) {
      update({ error: 'Reload to recover the interrupted cookbook restore.' });
      return;
    }
    update({ working: true, error: '' });
    try {
      const currentRelease = await checkRelease();
      if (!api.session || checkSession) await api.restore();
      update();
      if (!currentRelease || snapshot().paused) return;
      if (!s.scope) {
        const { space, choices } = await discover(api, api.session!.principalId, s.device, () => !!snapshot().paused);
        if (choices) { update({ chooseSpace: true, spaces: choices }); return; }
        if (!space || snapshot().paused) return;
        await bind(space, api.session!.principalId);
        s = snapshot();
        if (!s.scope) return;
      }
      if (api.session!.principalId !== s.scope.owner) throw new Error('Sign in with the household that owns this Space.');
      if (checkSession || !s.directoryChecked || Date.now() - s.directoryChecked >= 60000) {
        await refreshDirectory(s.scope.spaceId);
        s = snapshot();
      }
      if (!s.boundSpace || s.boundSpace.archived || s.boundSpace.kind !== 'shared') throw new Error('This Space is unavailable for sharing. Choose an active shared Space.');
      if (checkSession || !info.shoppingTrip || s.pending.some(p => p.kind === 'shopping-trip')) await checkTripSupport();
      for (let i = 0; i < 16; i++) {
        const latest = await refresh();
        if (!latest || latest.paused) return;
        s = latest;
        if (s.phase === 'preview') {
          if (!firstConnection(s)) return;
          await change(state => {
            if (!state.paused) reconcile(state, state.recipes.map(r => r.id).filter(id => !state.privateRecipes.includes(id)), [], hasProgress);
          }, 'Before initial household reconciliation');
          continue;
        }
        const req = exchangeRequest(s, info.shoppingTrip);
        try {
          const page = await api.exchange(req);
          await change(state => applyPage(state, req, page, hasProgress));
          s = snapshot();
          if (s.phase === 'ready' && !s.catchUp && !exchangeRequest(s, info.shoppingTrip).changes.length) return;
        } catch (err) {
          if (!(err instanceof ApiError && err.code === 'CURSOR_RESET_REQUIRED')) throw err;
          await change(stageAgain, 'Before downloading replacement history');
          s = snapshot();
        }
      }
      scheduleSave();
    } catch (error) {
      const reason = message(error);
      if (error instanceof ApiError && error.retryAfter) authRetryAt = Date.now() + error.retryAfter;
      if (s.scope && !snapshot().paused) {
        await change(state => {
          state.issue = reason; state.failures++;
          if (error instanceof ApiError && error.status === 429) state.rateLimitUntil = Date.now() + (error.retryAfter || 1000);
          state.retryAt = Date.now() + Math.max(error instanceof ApiError ? error.retryAfter : 0, Math.min(60000, 1000 * 2 ** Math.min(state.failures, 6)));
        });
        if (!(error instanceof ApiError && error.status === 401)) {
          clearTimeout(scheduled);
          scheduled = setTimeout(() => void run(), Math.max(100, snapshot().retryAt - Date.now() + 50));
        }
      }
      update({ error: reason, spaces: api.session ? info.spaces : [] });
    }
  });
}
export function run(force = false, checkSession = false): Promise<void> {
  nextWake = { force: force || !!nextWake?.force, checkSession: checkSession || !!nextWake?.checkSession };
  active ??= drain().finally(() => { active = undefined; update({ working: false }); });
  return active;
}
async function drain() {
  while (nextWake) {
    const wake = nextWake;
    nextWake = undefined;
    await pass(wake.force, wake.checkSession).catch(err => update({ error: message(err) }));
  }
}
export async function loadSpaces() {
  if (!api.session) await api.restore();
  update({ spaces: await api.spaces(), error: '' });
}
export async function login(password: string) {
  if (Date.now() < authRetryAt) throw new Error('Please wait before trying the household password again.');
  try {
    await syncLock(() => api.login(password));
    sessionChannel?.postMessage('changed');
    if (snapshot().scope) await change(s => { s.retryAt = 0; });
    await run(true, true);
  } catch (err) {
    if (err instanceof ApiError) authRetryAt = Date.now() + err.retryAfter;
    throw err;
  } finally { update(); }
}
export async function logout() {
  await syncLock(() => api.logout());
  sessionChannel?.postMessage('changed');
  update({ spaces: [], chooseSpace: false, error: '' });
}
export async function setPaused(paused: boolean) {
  await change(s => { s.paused = paused; s.retryAt = 0; });
  if (!paused) await run(true, true);
}
export async function connect(id: string, expected = snapshot()) {
  await syncLock(async () => {
    if (!await checkRelease() || snapshot().paused) throw new Error('Resume sync on the current release to choose a Space.');
    await api.restore();
    await loadSpaces();
    const space = info.spaces.find(item => item.id === id);
    if (!space || !api.session) throw new Error('Choose an active shared Space.');
    const scope = { appId: 'recipes' as const, spaceId: id, owner: api.session.principalId };
    if (expected.scope && !same(expected.scope, scope)) {
      await switchLibrary(expected, scope);
      return;
    }
    if (snapshot().scope && !same(snapshot().scope, scope)) throw new Error('The active Space changed. Review the selected Space again.');
    if (!snapshot().scope) await bind(space, scope.owner);
  });
  await run(true);
}
export async function approve(revision: number, recipes: string[], notes: string[]) {
  await syncLock(() => change(s => {
    if (revision !== s.revision) throw new Error('The preview changed. Review it again.');
    reconcile(s, recipes, notes, hasProgress);
  }, 'Before applying the connection preview'));
  await run(true);
}
export async function resolve(displayed: Review, choice: 'local' | 'server' | 'queued') {
  await syncLock(() => change(s => resolveReview(s, displayed, choice), 'Before resolving ' + displayed.kind + ' ' + displayed.id));
  await run(true);
}
export async function selectNote(id: string, sharing: boolean, expected: ReturnType<typeof snapshot>) {
  await change(s => {
    assertLibrary(s, expected);
    if (s.shareNotes.includes(id) !== expected.shareNotes.includes(id) || s.privateNotes[id] !== expected.privateNotes[id] ||
        s.sharedNotes[id] !== expected.sharedNotes[id] || !s.recipes.some(r => r.id === id)) throw new Error('The note changed. Review it again.');
    if (sharing) shareNote(s, id);
    else {
      s.shareNotes = s.shareNotes.filter(x => x !== id);
      if (s.sharedNotes[id]) s.privateNotes[id] = s.sharedNotes[id];
    }
  });
  afterSave();
}
export function startSync() {
  onPeerSave(scheduleSave);
  let followUp: ReturnType<typeof setTimeout>;
  const foreground = () => {
    if (document.hidden) return;
    void run(false, true);
    clearTimeout(followUp);
    followUp = setTimeout(() => {
      if (api.session && !snapshot()?.paused && !document.hidden) void run();
    }, 2500);
  };
  window.addEventListener('focus', foreground);
  window.addEventListener('pageshow', foreground);
  window.addEventListener('online', foreground);
  window.addEventListener('offline', () => update());
  document.addEventListener('visibilitychange', foreground);
  sessionChannel?.addEventListener('message', () => void run(true, true));
  setInterval(() => { if (!document.hidden) void run(false, true); }, 60000);
  foreground();
}
export function status() {
  const s = snapshot();
  if (s.paused) return 'Sync paused';
  if (releaseStatus() === 'outdated') return 'Update required';
  if (info.offline) return 'Offline';
  if (info.working) return 'Syncing';
  if (info.signedOut) return 'Sign in required';
  if (releaseStatus() === 'unavailable') return 'Release check unavailable';
  if (!s.scope && info.chooseSpace) return 'Choose a Space';
  if (s.issue || info.error || Object.keys(s.reviews).length || s.phase === 'preview') return 'Attention needed';
  if (!s.scope) return 'Device only';
  if (s.pending.length || s.catchUp || !s.lastSuccess) return 'Changes pending';
  return 'Synced';
}
