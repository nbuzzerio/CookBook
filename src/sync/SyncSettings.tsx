import { useReleaseStatus } from '../pwa/release';
import { useReloadGuard } from '../pwa/reload-guard';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import { tripRows, tripSchema } from '../domain/trip';
import { activity, afterSave, approve, connect, setPaused, loadSpaces, login, logout, resolve, run, selectNote, status, subscribeActivity } from './engine';
import { candidate, localValue, shareRecipe, type Cookbook, type Review } from './model';
import { keyOf, same } from './protocol';
import { change, downloadJson, recoveryExport, snapshot, subscribe } from './store';
import './sync.css';

export function SyncButton({ open }: { open: () => void }) {
  useReleaseStatus();
  useSyncExternalStore(subscribeActivity, activity);
  const s = useSyncExternalStore(subscribe, snapshot);
  const label = status();
  return <div className="sync-header"><button className="btn btn-secondary" title={label} onClick={() => {
    if (label === 'Update required') document.querySelector('.pwa-status button')?.scrollIntoView({block:'center'});
    if (!s.scope || label === 'Attention needed' || label === 'Sync paused' || label === 'Sign in required') open();
    void run(true, true);
  }}><RefreshCw size={15} aria-hidden="true"/>Sync</button><small aria-live="polite">{label}</small></div>;
}
type Action = (fn: () => Promise<unknown>) => void;
function recordLabel(kind: string) {
  return kind === 'shopping-trip' ? 'Household trip' : kind === 'shopping-note' ? 'Reminder' : kind === 'recipe' ? 'Recipe' : kind;
}
function Preview({ s, act }: { s: Cookbook; act: Action }) {
  const [uploads, setUploads] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  useReloadGuard(uploads.length > 0 || notes.length > 0);
  const rows = Object.values(s.staged);
  const locals = s.recipes.filter(r => !s.staged[keyOf('recipe', r.id)]);
  const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(x => x !== id) : [...values, id];
  return <section><h3>Review the recovered cookbook</h3>
    <p>{rows.length} shared records downloaded. Exact matches link automatically. Different versions stay available for review.</p>
    <ul>{rows.map(row => {
      const local = localValue(s, row.kind, row.recordId);
      return <li key={keyOf(row.kind, row.recordId)}>{recordLabel(row.kind)} · {row.recordId} — {candidate(s, row) || (row.deleted ? 'Shared deletion' : same(local, row.value) ? 'Exact match' : local ? 'Different versions' : 'Download')}</li>;
    })}</ul>
    {locals.length > 0 && <fieldset><legend>Upload selected local recipes</legend>{locals.map(r => <label key={r.id}><input type="checkbox" checked={uploads.includes(r.id)} onChange={() => setUploads(toggle(uploads, r.id))}/>{r.name}</label>)}</fieldset>}
    {Object.keys(s.privateNotes).length > 0 && <fieldset><legend>Share selected personal reminders</legend>{Object.entries(s.privateNotes).map(([id, note]) => <label key={id}><input type="checkbox" checked={notes.includes(id)} onChange={() => setNotes(toggle(notes, id))}/>{s.recipes.find(r => r.id === id)?.name ?? id} · {note}</label>)}</fieldset>}
    <p>Unselected local recipes and reminders stay private. Applying your choices resumes sharing after recovery.</p>
    <button className="btn btn-primary" onClick={() => act(() => approve(s.revision, uploads, notes))}>Apply recovery choices</button>
  </section>;
}
function TripSummary({ value }: { value: unknown }) {
  if (!value) return <p>No active trip</p>;
  const parsed = tripSchema.safeParse(value);
  if (!parsed.success) return <p>Unsupported trip</p>;
  return <>
    {parsed.data.selections.map(s => <p key={s.recipeId}>{s.name} · {s.servings} servings</p>)}
    <ul>{tripRows(parsed.data).map(item => <li key={item.key}>
      {item.name} · {item.amount} · {item.mark.purchased ? 'Purchased' : item.atHome ? 'At home' : 'To buy'} · {item.department}
    </li>)}</ul>
  </>;
}
function Comparison({ row, s, act }: { row: Review; s: Cookbook; act: Action }) {
  const local = row.local; const remote = row.remote?.value ?? null;
  const queued = s.pending.filter(p => p.recordId === row.id && p.kind === row.kind).at(-1);
  const differentQueue = queued && !same(queued.value, local);
  const trip = row.kind === 'shopping-trip';
  const canUseLocal = trip ? row.id === 'active' && (!!local || queued?.value === null) : ['recipe', 'shopping-note'].includes(row.kind);
  function send(choice: 'local' | 'queued') {
    const value = choice === 'queued' ? queued?.value : local;
    if (trip && !window.confirm(value ? 'Replace the entire household trip with this version for everyone in the Space?' : 'Finish the household trip for everyone in the Space?')) return;
    act(() => resolve(row, choice));
  }
  const fields = local && remote && typeof local === 'object' && typeof remote === 'object'
    ? [...new Set([...Object.keys(local), ...Object.keys(remote)])].filter(k => !same((local as Record<string, unknown>)[k], (remote as Record<string, unknown>)[k])) : [];
  const scalarChanges = fields.flatMap(field => {
    const before = (local as Record<string, unknown>)[field];
    const after = (remote as Record<string, unknown>)[field];
    if ([before, after].some(v => v != null && typeof v === 'object')) return [];
    return [{ field, before: String(before ?? 'Unset'), after: String(after ?? 'Unset') }];
  });
  return <section className="sync-comparison"><h4>{recordLabel(row.kind)} · {row.id}</h4><p>{row.reason}</p>
    {fields.length > 0 && <p>Changed fields · {fields.join(', ')}</p>}
    {scalarChanges.map(({field,before,after}) => <dl className="sync-difference" key={field}>
      <dt>{field} on this device</dt><dd>{before}</dd><dt>{field} in the shared Space</dt><dd>{after}</dd>
    </dl>)}
    {row.kind === 'recipe' && <p>Accepting the shared version can change the steps or ingredients shown on this device. Saved progress and personal reminders remain in recovery copies.</p>}
    {trip && <p>Compare the lists before choosing a whole trip. Either choice saves a recovery copy. Your private list stays separate.</p>}
    <div className="sync-copies">{[['This device', local], ['Shared Space', remote]].map(([name, value]) => <details key={String(name)}><summary>{String(name)}</summary>{trip && <TripSummary value={value}/>}<pre>{value ? JSON.stringify(value, null, 2) : 'No current record'}</pre></details>)}</div>
    {differentQueue && <details><summary>Previously queued on this device</summary>{trip && <TripSummary value={queued.value}/>}<pre>{JSON.stringify(queued.value, null, 2) ?? 'Deletion'}</pre><button className="btn btn-secondary" onClick={() => send('queued')}>Use previously queued version</button></details>}
    <button className="btn btn-secondary" onClick={() => downloadJson('countertop-comparison.json', { ...row, queued: queued?.value })}>Export both copies</button>
    {canUseLocal && <button className="btn btn-secondary" onClick={() => send('local')}>{trip && !local ? 'Finish household trip' : row.remote?.deleted && local ? 'Restore local copy to Space' : !local && remote ? 'Delete the shared copy' : 'Use local version in Space'}</button>}
    {(!row.remote || !candidate(s, row.remote)) && <button className="btn btn-secondary" onClick={() => act(() => resolve(row, 'server'))}>{!row.remote ? trip ? 'Discard shared draft on this device' : 'Keep on this device' : row.remote.deleted ? 'Accept deletion on this device' : 'Use shared version on this device'}</button>}
  </section>;
}
export function SyncSettings({ onBackup }: { onBackup: () => void }) {
  const s = useSyncExternalStore(subscribe, snapshot);
  const release = useReleaseStatus();
  const a = useSyncExternalStore(subscribeActivity, activity);
  const [expanded, setExpanded] = useState(location.hash === '#/settings/sync');
  const [password, setPassword] = useState('');
  const [space, setSpace] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useReloadGuard(busy || !!password || (!!space && space !== s.scope?.spaceId));
  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not complete this change.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const open = () => { if (location.hash === '#/settings/sync') { setExpanded(true); document.getElementById('advanced-sync')?.scrollIntoView(); } };
    open(); window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  useEffect(() => {
    if (expanded && a.signedIn && release === 'current' && s.scope) void loadSpaces().catch(err => setError(String(err)));
  }, [expanded, a.signedIn, release, s.scope?.spaceId]);
  const chosen = space || s.scope?.spaceId || '';
  return <details className="data-section card sync-settings" id="advanced-sync" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>Advanced sync settings</summary>
    <p role="status">{status()} · {s.pending.length} pending {s.pending.length === 1 ? 'change' : 'changes'}{s.lastSuccess > 0 && ' · Last synced ' + new Date(s.lastSuccess).toLocaleString()}</p>
    <fieldset disabled={busy} className="sync-controls">
      <div className="sync-tools"><button className="btn btn-secondary" onClick={() => act(async () => onBackup())}>Save cookbook backup</button>
      <button className="btn btn-secondary" onClick={() => act(async () => downloadJson('countertop-sync-recovery.json', await recoveryExport()))}>Download recovery copies</button></div>
      {s.migrationWarning && <p>{s.migrationWarning}</p>}
      {!a.signedIn ? <form onSubmit={e => { e.preventDefault(); const entered = password; setPassword(''); void act(() => login(entered)); }}>
        <label>Household password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required/></label><button className="btn btn-primary">Sign in</button>
      </form> : <><p>Signed in to your household. <button className="text-button" onClick={() => act(logout)}>Sign out</button></p>
      <button className="btn btn-secondary" onClick={() => act(() => setPaused(!s.paused))}>{s.paused ? 'Resume sync' : 'Pause sync'}</button>
      {!s.scope && a.chooseSpace && !s.paused && <section><h3>Choose a shared Space</h3>
        <label htmlFor="sync-space">Shared Space</label><select id="sync-space" value={chosen} onChange={e => setSpace(e.target.value)}><option value="">Choose a Space</option>{a.spaces.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}</select>
        <button className="btn btn-secondary" disabled={!chosen || release !== 'current'} onClick={() => act(() => connect(chosen))}>Use this Space</button>
      </section>}
      {s.scope && <section><p>Shared Space · {s.boundSpace?.name ?? s.scope.spaceId}</p>
        {!a.offline && !s.paused && !a.working && !a.shoppingTrip && <p>Household trip support could not be verified. Trip uploads stay on this device until the service confirms support.</p>}
        {a.spaces.some(sp => sp.id !== s.scope?.spaceId) && <details><summary>Change Space</summary>
          <p>This device keeps each Space’s cookbook, queued changes, notes and cooking progress separately. Returning to a Space resumes its queue.</p>
          <label>Destination Space<select value={chosen} onChange={e => setSpace(e.target.value)}>{a.spaces.map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}</select></label>
          <button className="btn btn-secondary" disabled={s.paused || release !== 'current' || chosen === s.scope.spaceId} onClick={() => act(async () => { location.hash='/settings/sync'; await connect(chosen, s); setSpace(''); })}>Switch cookbook Space</button>
        </details>}</section>}</>}
      {s.phase === 'staging' && <p>Downloading the Space for comparison. Local changes are safe.</p>}
      {a.signedIn && !s.initialConnection && s.phase === 'preview' && <Preview key={s.revision} s={s} act={act}/>}
      {s.phase === 'ready' && <>
        {Object.values(s.reviews).map(row => <Comparison key={row.generation} s={s} row={row} act={act}/>)}
        {s.privateRecipes.length > 0 && <section><h3>Recipes kept on this device</h3>{s.recipes.filter(r => s.privateRecipes.includes(r.id)).map(r => <button key={r.id} className="btn btn-secondary" onClick={() => act(async () => {
          await change(state => {
            if (state.revision !== s.revision) throw new Error('The library changed. Review again.');
            shareRecipe(state, r.id);
          }); afterSave();
        })}>Share {r.name}</button>)}</section>}
        {Object.entries({...s.sharedNotes,...s.privateNotes}).some(([id]) => !s.recipes.some(r => r.id === id)) &&
          <section><h3>Reminders for missing recipes</h3>{Object.entries({...s.sharedNotes,...s.privateNotes}).filter(([id]) => !s.recipes.some(r => r.id === id)).map(([id,note]) => <p key={id}>{id} · {note}</p>)}</section>}
        <fieldset><legend>Share edits to these shopping reminders</legend><p>Turning sharing off keeps future edits on this device. The last shared reminder stays in the Space.</p>
          {s.recipes.map(r => <label key={r.id}><input type="checkbox" checked={s.shareNotes.includes(r.id)} onChange={e => { const checked = e.target.checked; void act(() => selectNote(r.id, checked, s)); }}/>{r.name}</label>)}
        </fieldset>
      </>}
      {(error || a.error || s.issue) && <p role="alert">{error || a.error || s.issue}</p>}
    </fieldset>
  </details>;
}
