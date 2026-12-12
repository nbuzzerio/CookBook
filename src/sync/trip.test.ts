import { describe, expect, it } from 'vitest';
import { sampleRecipes } from '../data';
import { emptyTrip, snapshotSelection, tripRows, type ManualItem, type Trip } from '../domain/trip';
import {
  activeTrip, applyPage, editTrip, exchangeRequest, finishSharedTrip, fresh,
  recognizeLegacyTrip, reconcile, resolveReview, shareTrip, stageAgain, useSharedTrip, type Cookbook,
} from './model';
import { keyOf, type Page, type Snapshot } from './protocol';

const id = 'active';
const kind = 'shopping-trip';
const key = keyOf(kind, id);
const owner = crypto.randomUUID();
const spaceId = crypto.randomUUID();
const manual = (name: string, quantity = 1): ManualItem => ({ id: crypto.randomUUID(), name, quantity });
const milk = manual('Milk');
const eggs = manual('Eggs', 12);
const initial = { ...emptyTrip(), manual: [milk, eggs] };

function row(value: Trip | null, version = '1'): Snapshot {
  return { kind, recordId: id, value, schemaVersion: 1, deleted: !value, people: [], updatedBy: owner,
    serverVersion: version, updatedAt: 'now', createdAt: 'now', deviceId: crypto.randomUUID() };
}
function apply(s: Cookbook, changes: Snapshot[], results: Page['results'] = [], hasMore = false, request = exchangeRequest(s)) {
  applyPage(s, request, { protocolVersion: 1, changes, results, hasMore, cursor: crypto.randomUUID(),
    rejected: [], acceptedOperationIds: [], conflicts: [] }, () => false);
}
function connected(trip?: Trip): Cookbook {
  const s = fresh();
  s.scope = { owner, appId: 'recipes', spaceId };
  s.boundSpace = { id: spaceId, name: 'Family', archived: false, kind: 'shared', serverVersion: '1' };
  stageAgain(s);
  apply(s, trip ? [row(trip)] : []);
  reconcile(s, [], [], () => false);
  if (trip) useSharedTrip(s, true);
  return s;
}
function ack(s: Cookbook, version: string, hasMore = false) {
  const op = exchangeRequest(s).changes[0];
  const value = op.type === 'delete' ? null : op.value as Trip;
  apply(s, hasMore ? [] : [row(value, version)], [{ status: 'accepted', serverVersion: version, operationId: op.operationId }], hasMore);
}
function conflict(s: Cookbook, remote: Trip | null, version = '2', request = exchangeRequest(s)) {
  const current = row(remote, version);
  apply(s, [current], [{ status: 'conflict', code: 'VERSION_CONFLICT', operationId: request.changes[0].operationId,
    current, serverVersion: version }], false, request);
}
function purchase(s: Cookbook, name: string) {
  const trip = activeTrip(s);
  const item = tripRows(trip).find(row => row.name === name)!;
  editTrip(s, trip, { ...trip, marks: [...trip.marks, { key: item.key, purchased: true }] });
}
function add(s: Cookbook, item: ManualItem) {
  const trip = activeTrip(s);
  editTrip(s, trip, { ...trip, manual: [...trip.manual, item] });
}

describe('upgrade after an older client downloaded a trip', () => {
  function legacy(remote: Snapshot) {
    const s = connected();
    s.remote[key] = remote;
    s.reviews[key] = { generation: crypto.randomUUID(), kind, id, local: null, remote: structuredClone(remote),
      reason: 'Unsupported record format. Export the raw copy for review.' };
    return s;
  }

  it('recognizes a valid retained trip or tombstone without opening it, editing the private trip or sending changes', () => {
    for (const value of [initial, null]) {
      const s = legacy(row(value));
      const local = s.localTrip;
      recognizeLegacyTrip(s);
      expect(s.sharedTrip).toEqual(value);
      expect(activeTrip(s)).toBe(local);
      expect(s.reviews[key]).toBeUndefined();
      expect(s.pending).toEqual([]);
    }
  });

  it('leaves unsupported, ambiguous or conflicting copies available for review', () => {
    const cases: ((s: Cookbook) => void)[] = [
      s => { s.reviews[key].local = initial; },
      s => { s.reviews[key].reason = 'Conflict'; },
      s => { s.remote[key] = row(null, '2'); },
      s => { s.boundSpace!.archived = true; },
      s => { s.awaitingSnapshots[key] = row(null); },
      s => { s.pending.push({ id: crypto.randomUUID(), device: s.device, scope: s.scope!, kind, recordId: id, value: initial }); },
      s => { s.reviews[key].remote = s.remote[key] = { ...row(initial), schemaVersion: 2 }; },
      s => { s.reviews[key].remote = s.remote[key] = { ...row(initial), value: { ...initial, unknown: true } }; },
    ];
    for (const alter of cases) {
      const s = legacy(row(initial));
      alter(s);
      const before = structuredClone(s);
      recognizeLegacyTrip(s);
      expect(s).toEqual(before);
    }
  });
});

describe('household trip consent and isolation', () => {
  it('never uploads private selections, reminders, extension fields or staples during connection or reconciliation', () => {
    const s = connected();
    const recipe = sampleRecipes[0];
    s.privateNotes[recipe.id] = 'Secret brand';
    s.staples = [manual('Secret staple')];
    const selection = snapshotSelection({ ...recipe, ingredients: recipe.ingredients.map(i => ({ ...i, provenance: 'Secret metadata' })) }, 5);
    s.localTrip = { ...initial, selections: [selection] };
    purchase(s, 'Milk');
    const privateTrip = structuredClone(s.localTrip);
    stageAgain(s);
    apply(s, []);
    reconcile(s, [], [], () => false);
    expect(exchangeRequest(s).changes).toEqual([]);
    shareTrip(s, privateTrip);
    expect(s.localTrip).toEqual(privateTrip);
    expect(s.sharedTrip!.tripId).not.toBe(privateTrip.tripId);
    expect(activeTrip(s)).toEqual(s.sharedTrip);
    expect(exchangeRequest(s).changes).toMatchObject([{ type: 'put', kind, recordId: id, baseServerVersion: null,
      value: { manual: initial.manual, selections: [selection], marks: privateTrip.marks } }]);
    expect(JSON.stringify(exchangeRequest(s))).not.toContain('Secret');
    expect(exchangeRequest(s, false).changes).toEqual([]);
    ack(s, '1');
    useSharedTrip(s, false);
    add(s, manual('Personal purchase'));
    expect(s.sharedTrip!.manual).toEqual(initial.manual);
    expect(exchangeRequest(s).changes).toEqual([]);
    expect(() => shareTrip(s, s.localTrip)).toThrow('existing household trip');
  });

  it('refuses stale consent, inactive or personal Spaces, stale edits, duplicate shares and oversize payloads', () => {
    const s = connected();
    const stale = s.localTrip;
    add(s, milk);
    expect(() => shareTrip(s, stale)).toThrow('changed');
    expect(() => editTrip(s, stale, initial)).toThrow('changed');
    s.boundSpace!.kind = 'personal';
    expect(() => shareTrip(s, s.localTrip)).toThrow('active household Space');
    s.boundSpace!.kind = 'shared';
    s.boundSpace!.archived = true;
    expect(() => shareTrip(s, s.localTrip)).toThrow('active household Space');
    s.boundSpace!.archived = false;
    s.localTrip.manual = Array.from({ length: 200 }, () => manual('é'.repeat(180)));
    expect(() => shareTrip(s, s.localTrip)).toThrow('64 KiB');
    expect(s.sharedTrip).toBeNull();
    expect(s.pending).toHaveLength(0);
    s.localTrip = initial;
    shareTrip(s, s.localTrip);
    expect(() => shareTrip(s, s.sharedTrip!)).toThrow();
    s.scope!.spaceId = crypto.randomUUID();
    expect(() => exchangeRequest(s)).toThrow('different device or Space');
  });

  it('leaves a received trip separate until selected and never installs unvalidated records', () => {
    const s = connected();
    add(s, manual('Private'));
    apply(s, [row(initial)]);
    expect(s.usingShared).toBe(false);
    expect(activeTrip(s).manual[0].name).toEqual('Private');
    useSharedTrip(s, true);
    apply(s, [{ ...row(initial, '2'), value: { ...initial, privateNotes: { extra: 'Private' } } }]);
    expect(s.reviews[key].reason).toContain('Invalid');
    expect(s.sharedTrip).toEqual(initial);
    expect(() => resolveReview(s, s.reviews[key], 'server')).toThrow('Invalid');
    expect(exchangeRequest(s).changes).toEqual([]);
  });
});

describe('household trip replay and conflicts', () => {
  it('rebases independent purchases and additions made offline, including edits during an in-flight retry', () => {
    const pc = connected(initial);
    const phone = connected(initial);
    purchase(pc, 'Milk');
    purchase(phone, 'Eggs');
    const request = structuredClone(exchangeRequest(phone));
    add(pc, manual('Pears'));
    add(phone, manual('Coffee'));
    add(phone, manual('Bread'));
    expect(phone.pending).toHaveLength(2);
    expect(exchangeRequest(structuredClone(phone))).toEqual(request);
    ack(pc, '2');
    ack(pc, '3');
    conflict(phone, pc.sharedTrip, '3', request);
    expect(phone.reviews).toEqual({});
    expect(phone.pending).toHaveLength(1);
    const merged = exchangeRequest(phone).changes[0];
    expect(merged.operationId).not.toBe(request.changes[0].operationId);
    expect(merged.baseServerVersion).toBe('3');
    expect(phone.sharedTrip!.manual.map(item => item.name)).toEqual(['Milk', 'Eggs', 'Pears', 'Coffee', 'Bread']);
    expect(tripRows(phone.sharedTrip!).filter(item => item.mark.purchased).map(item => item.name).sort()).toEqual(['Eggs', 'Milk']);
    ack(phone, '4');
    apply(pc, [row(phone.sharedTrip, '4')]);
    expect(pc.sharedTrip).toEqual(phone.sharedTrip);
    expect(pc.pending).toHaveLength(0);
  });

  it('keeps the exact common ancestor after acknowledgement on an earlier page and a private view switch', () => {
    const s = connected(initial);
    const privateTrip = s.localTrip;
    const remote = connected(initial);
    purchase(s, 'Milk');
    purchase(remote, 'Milk');
    ack(s, '2', true);
    expect(s.remote[key].serverVersion).toBe('1');
    add(s, manual('Soap'));
    expect(s.pending[0].tripBase).toEqual(remote.sharedTrip);
    useSharedTrip(s, false);
    purchase(remote, 'Eggs');
    conflict(s, remote.sharedTrip, '3');
    expect(s.usingShared).toBe(false);
    expect(activeTrip(s)).toEqual(privateTrip);
    expect(s.sharedTrip!.marks).toHaveLength(2);
    expect(s.awaitingSnapshots).toEqual({});
    expect(exchangeRequest(s).changes[0].baseServerVersion).toBe('3');
  });

  it('installs a newer download already consumed before a lost acknowledgement was replayed', () => {
    const s = connected(initial);
    purchase(s, 'Milk');
    const sent = structuredClone(exchangeRequest(s));
    const later = { ...s.sharedTrip!, manual: [...initial.manual, manual('Bananas')] };
    // The service accepted the original operation, then another member added
    // bananas. A pull can advance the cursor before the write is retried.
    apply(s, [row(s.sharedTrip, '2'), row(later, '3')], [], false, exchangeRequest(s, false));
    expect(s.sharedTrip!.manual).toHaveLength(2);
    expect(exchangeRequest(s).changes).toEqual(sent.changes);
    apply(s, [], [{ status: 'accepted', serverVersion: '2', operationId: sent.changes[0].operationId }]);
    expect(s.sharedTrip).toEqual(later);
    add(s, manual('Coffee'));
    expect(exchangeRequest(s).changes[0]).toMatchObject({ baseServerVersion: '3',
      value: { manual: [...later.manual, expect.objectContaining({ name: 'Coffee' })] } });
  });

  it('promotes a disconnected draft from the accepted head and rebases a replayed conflict onto the freshest page', () => {
    const s = connected(initial);
    purchase(s, 'Milk');
    const accepted = s.sharedTrip!;
    const soap = manual('Soap');
    add(s, soap);
    const reopened = structuredClone(s);
    ack(reopened, '2', true);
    expect(reopened.pending[0].tripBase).toEqual(accepted);
    expect(exchangeRequest(reopened).changes[0].baseServerVersion).toBe('2');
    const stale = { ...accepted, manual: [...accepted.manual, manual('Pasta')] };
    const latest = { ...stale, manual: [...stale.manual, manual('Bread')] };
    apply(reopened, [row(accepted, '2'), row(stale, '3'), row(latest, '4')], [], false, exchangeRequest(reopened, false));
    conflict(reopened, stale, '3');
    expect(reopened.reviews).toEqual({});
    expect(exchangeRequest(reopened).changes[0]).toMatchObject({ baseServerVersion: '4',
      value: { manual: [...latest.manual, soap], marks: accepted.marks } });
  });

  it('keeps both versions when a quantity or removal conflicts, and guards stale review choices', () => {
    const s = connected(initial);
    editTrip(s, initial, { ...initial, manual: [{ ...milk, quantity: 2 }, eggs] });
    conflict(s, { ...initial, manual: [{ ...milk, quantity: 3 }, eggs] });
    expect(exchangeRequest(s).changes).toHaveLength(0);
    const stale = s.reviews[key];
    expect(stale.local).toEqual(s.sharedTrip);
    const deleted = { ...initial, manual: [eggs] };
    apply(s, [row(deleted, '3')]);
    expect(() => resolveReview(s, stale, 'local')).toThrow('changed');
    expect(s.reviews[key].remote?.value).toEqual(deleted);
    resolveReview(s, s.reviews[key], 'server');
    expect(s.sharedTrip).toEqual(deleted);
    expect(s.pending).toHaveLength(0);
  });

  it('does not mark a larger order as purchased or reapply a pantry amount to a deleted row', () => {
    const s = connected(initial);
    purchase(s, 'Milk');
    conflict(s, { ...initial, manual: [...initial.manual, manual('Milk')] });
    expect(s.reviews[key]).toBeDefined();
    expect(exchangeRequest(s).changes).toEqual([]);
    const other = connected(initial);
    const milkRow = tripRows(initial).find(i => i.name === 'Milk')!;
    editTrip(other, initial, { ...initial, marks: [{ key: milkRow.key, available: 0.5 }] });
    conflict(other, { ...initial, manual: [eggs] });
    expect(other.reviews[key]).toBeDefined();
  });

  it('preserves an explicit undo for review when another device removed that grocery', () => {
    const purchased = { ...initial, marks: [{ key: tripRows(initial).find(item => item.name === 'Milk')!.key, purchased: true }] };
    const s = connected(purchased);
    editTrip(s, purchased, { ...purchased, marks: [] });
    conflict(s, { ...initial, manual: [eggs] });
    expect(s.reviews[key].local).toEqual(initial);
    expect(exchangeRequest(s).changes).toHaveLength(0);
  });

  it('merges an independent removal, preserves an independent purchase and rejects edit versus delete', () => {
    const s = connected(initial);
    const pc = connected(initial);
    purchase(s, 'Milk');
    conflict(s, { ...initial, manual: [milk] });
    expect(s.sharedTrip!.manual).toEqual([milk]);
    expect(s.sharedTrip!.marks[0].purchased).toBe(true);
    editTrip(pc, initial, { ...initial, manual: [eggs] });
    conflict(pc, { ...initial, manual: [{ ...milk, quantity: 4 }, eggs] });
    expect(pc.reviews[key]).toBeDefined();
  });

  it('finishes using a tombstone and requires new consent to start the next shared trip', () => {
    const s = connected(initial);
    const local = s.localTrip;
    expect(() => editTrip(s, initial, emptyTrip())).toThrow('Finish');
    finishSharedTrip(s, initial);
    expect(s.sharedTrip).toBeNull();
    expect(activeTrip(s)).toEqual(local);
    expect(exchangeRequest(s).changes[0]).toMatchObject({ type: 'delete', baseServerVersion: '1' });
    expect(() => shareTrip(s, local)).toThrow('existing household trip');
    ack(s, '2');
    add(s, manual('New household order'));
    expect(s.pending).toHaveLength(0);
    shareTrip(s, s.localTrip);
    expect(exchangeRequest(s).changes[0]).toMatchObject({ type: 'put', baseServerVersion: '2', resurrect: true });
    expect(s.sharedTrip!.tripId).not.toBe(initial.tripId);
    const phone = connected(initial);
    apply(phone, [row(null, '2'), row(s.sharedTrip, '3')]);
    expect(phone.usingShared).toBe(false);
    expect(phone.sharedTrip).toEqual(s.sharedTrip);
  });

  it('does not merge across finish, remote replacement or a reset of service history', () => {
    const s = connected(initial);
    purchase(s, 'Milk');
    conflict(s, null);
    expect(s.reviews[key].remote?.deleted).toBe(true);
    resolveReview(s, s.reviews[key], 'local');
    expect(exchangeRequest(s).changes[0]).toMatchObject({ resurrect: true, baseServerVersion: '2' });
    expect(s.sharedTrip!.tripId).not.toBe(initial.tripId);
    const stale = connected(initial);
    purchase(stale, 'Eggs');
    conflict(stale, s.sharedTrip, '3');
    expect(stale.reviews[key]).toBeDefined();
    const nextTrip = emptyTrip();
    conflict(s, nextTrip, '3');
    expect(s.reviews[key].remote?.value).toEqual(nextTrip);
    const phone = connected(initial);
    finishSharedTrip(phone, initial);
    conflict(phone, { ...initial, manual: [...initial.manual, manual('Onion')] });
    expect(phone.reviews[key].local).toBeNull();
    expect(exchangeRequest(phone).changes).toEqual([]);
    const queue = structuredClone(s.pending);
    stageAgain(s);
    apply(s, [row(nextTrip, '3')]);
    reconcile(s, [], [], () => false);
    expect(s.pending).toEqual(queue);
    expect(exchangeRequest(s).changes).toEqual([]);
  });
});
