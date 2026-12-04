import { ApiError, SyncApi } from './api';
import type { Space } from './protocol';

// Keep the original Countertop namespace so concurrent and older devices agree.
async function householdId(owner: string) {
  const seed = new TextEncoder().encode('countertop:household-space:' + owner);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', seed)).slice(0, 16);
  hash[6] = (hash[6] & 15) | 0x40;
  hash[8] = (hash[8] & 63) | 0x80;
  const hex = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

export async function discover(api: SyncApi, owner: string, device: string, paused: () => boolean) {
  const all = await api.spaces(true);
  const spaces = all.filter(space => !space.archived);
  if (!spaces.length) {
    if (all.length) throw new Error('Restore an archived shared Space to resume synchronization.');
    const id = await householdId(owner);
    if (paused()) return {};
    try { await api.call('/spaces', { id, name: 'Household', kind: 'shared' }); }
    catch (err) { if (!(err instanceof ApiError && err.code === 'ID_EXISTS')) throw err; }
    const space = (await api.spaces()).find(item => item.id === id);
    if (!space) throw new Error('The household Space is unavailable. Check the service directory.');
    return { space };
  }
  if (spaces.length === 1) return { space: spaces[0] };
  const established: Space[] = [];
  for (const space of spaces) {
    if (paused()) return {};
    const page = await api.exchange({ protocolVersion: 1, appId: 'recipes', deviceId: device,
      spaceId: space.id, cursor: null, changes: [], limit: 1 });
    if (page.changes.length) established.push(space);
  }
  return established.length === 1 ? { space: established[0] } : { choices: spaces };
}
