import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { CheckCheck, ChevronDown, Copy, LockKeyhole, Plus, Printer, RotateCcw, Search, ShoppingBasket, UsersRound, X } from 'lucide-react';
import { departments, type ManualItem, type TripRow } from '../../domain/trip';
import type { ShoppingNotes } from '../../domain/shoppingNotes';
import { activeTrip, type Cookbook } from '../../sync/model';
import { activity, subscribeActivity } from '../../sync/engine';
import { useReloadGuard } from '../../pwa/reload-guard';
import { useTripActions } from './actions';
import { GroceryEditor } from './GroceryEditor';
import { draftSummary, GroceryRow } from './GroceryRow';
import type { AdjustmentDraft } from './adjustmentDraft';
import { TripPlan } from './TripPlan';
import { purchaseList } from './purchaseList';
import './shopping.css';

type Props = { cookbook: Cookbook; shoppingNotes: ShoppingNotes; rows: TripRow[] };

type DraftEntry = { tripId: string; draft: AdjustmentDraft };

// Keep drafts above both the row groups and the active trip. A household
// finish can return this screen to the private trip during a sync.
export function ShoppingList(props: Props) {
  const tripId = (props.cookbook.usingShared ? 'household:' : 'private:') + activeTrip(props.cookbook).tripId;
  const [entries, setEntries] = useState<DraftEntry[]>([]);
  useReloadGuard(entries.length > 0);
  function updateDraft(key: string, draft?: AdjustmentDraft, owner = tripId) {
    setEntries(previous => {
      const next = previous.filter(entry => entry.tripId !== owner || entry.draft.original.key !== key);
      if (draft) next.push({ tripId: owner, draft });
      return next;
    });
  }
  const drafts = new Map(entries.filter(entry => entry.tripId === tripId).map(({ draft }) => [draft.original.key, draft]));
  return <ActiveList key={tripId} {...props} drafts={drafts} updateDraft={updateDraft}>
    {entries.filter(entry => entry.tripId !== tripId).map(({ tripId: owner, draft }) =>
      <div className="grocery-detail" key={owner + draft.original.key}>
        <p role="alert" className="trip-error">The active trip changed. Your unsaved edits for {draft.original.name} belong to the previous trip.</p>
        <p>{draftSummary(draft.original, draft)}</p>
        <button className="text-button" onClick={() => updateDraft(draft.original.key, undefined, owner)}>Discard draft</button>
      </div>)}
  </ActiveList>;
}

function ActiveList({ cookbook, shoppingNotes, rows, drafts, updateDraft, children }: Props & {
  drafts: Map<string, AdjustmentDraft>;
  updateDraft: (key: string, draft?: AdjustmentDraft) => void;
  children: ReactNode;
}) {
  const trip = activeTrip(cookbook);
  const shared = cookbook.usingShared;
  const actions = useTripActions(cookbook);
  const access = useSyncExternalStore(subscribeActivity, activity);
  const [options, setOptions] = useState(false);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('');
  const [editor, setEditor] = useState<ManualItem | 'new'>();
  const [undo, setUndo] = useState('');
  const [added, setAdded] = useState<ManualItem>();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const outstanding = rows.filter(row => !row.mark.purchased && !row.atHome);
  const purchased = rows.filter(row => row.mark.purchased);
  const hidden = purchased.filter(row => row.mark.hidden);
  const atHome = rows.filter(row => row.atHome);
  const last = purchased.find(row => row.key === undo && !row.mark.hidden);
  const remaining = outstanding.length;
  const notes = shared ? cookbook.sharedNotes : shoppingNotes;
  const plainText = purchaseList(trip, rows, notes);
  const pending = cookbook.pending.some(p => p.kind === 'shopping-trip');
  const review = cookbook.reviews['shopping-trip:active'];
  const canShare = access.shoppingTrip && !cookbook.paused && cookbook.phase === 'ready' && !pending && !review;
  const filter = (row: TripRow) => (!department || department === row.department) &&
    [row.name, row.preparation, row.department, ...row.contributions.map(c => c.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase());

  useEffect(() => { setCopy('idle'); }, [plainText]);
  useEffect(() => {
    if (!undo && !added) return;
    const timer = setTimeout(() => { setUndo(''); setAdded(undefined); }, added ? 3500 : 7000);
    return () => clearTimeout(timer);
  }, [undo, added]);

  function editManual(item: ManualItem | 'new') {
    actions.setError('');
    setEditor(item);
  }
  async function toggle(row: TripRow) {
    const saved = await actions.toggle(row);
    if (saved) {
      setAdded(undefined);
      setUndo(saved.purchased ? row.key : '');
    }
  }
  function group(title: string, items: TripRow[]) {
    const found = items.filter(filter);
    return found.length > 0 && <section className="shopping-category" key={title} aria-label={title}>
      <h2>{title}<span>{found.length}</span></h2>
      <ul>{found.map(row => <GroceryRow key={row.key} row={row} trip={trip} actions={actions} toggle={toggle} editManual={editManual}
        draft={drafts.get(row.key)} updateDraft={updateDraft}/>)}</ul>
    </section>;
  }
  async function copyList() {
    try {
      await navigator.clipboard.writeText(plainText);
      setCopy('copied');
    } catch { setCopy('manual'); }
  }
  const filtered = !!(department || query);
  function clearFilters() { setDepartment(''); setQuery(''); }
  return <div className="shopping-page">
    <header className="shopping-heading trip-line">
      <div>
        <p className="eyebrow">{shared ? <><UsersRound size={15}/>HOUSEHOLD · {cookbook.boundSpace?.name}</> : <><LockKeyhole size={14}/>PRIVATE · THIS DEVICE</>}</p>
        <h1>The shopping list.</h1>
      </div>
      <div className="trip-line trip-options">
        {cookbook.sharedTrip && <button className="btn btn-secondary" onClick={() => void actions.switchTrip()}>
          {shared ? 'Open private trip' : 'Open household trip'}
        </button>}
        <button className="text-button" aria-expanded={options} onClick={() => setOptions(!options)}>Trip options <ChevronDown size={16}/></button>
      </div>
    </header>
    {options && <section className="card trip-settings" aria-label="Manage shopping trip">
      <div className="trip-line">
        {shared ? <p>Everyone in this Space can edit these groceries and checks. Your original private trip stays on this device.</p>
          : cookbook.sharedTrip ? <p>A separate household list is available. Your private trip stays on this device.</p>
          : canShare ? <>
            <p>Share a copy of the trip with everyone in {cookbook.boundSpace?.name}. Keep your original list here.</p>
            <button className="btn btn-primary" onClick={() => void actions.share()} disabled={!rows.length || actions.busy}>Share trip</button>
          </> : <p>Sharing needs a connected household Space with trip support and no pending trip changes. <a href="#/settings/sync">Check sync settings</a></p>}
        <button className="btn btn-secondary" onClick={() => void actions.finish()} disabled={actions.busy}>{shared ? 'Finish household trip' : 'Start new trip'}</button>
      </div>
      {!shared && cookbook.restoredTrips?.map((saved, index) => <button key={index} className="text-button" onClick={() => void actions.openCopy(index)}>
        Open private backup copy {index + 1} · {saved.selections.length} recipes, {saved.manual.length} extras
      </button>)}
    </section>}
    {review ? <p className="trip-error">Household trip needs review. <a href="#/settings/sync">Compare both versions</a></p>
      : (pending || shared && (!access.shoppingTrip || cookbook.paused)) && <p role="status" className="trip-hint">
        {pending ? 'Trip changes saved here, waiting to sync.' : 'Viewing the saved household copy. Sync is unavailable.'} <a href="#/settings/sync">Check sync</a>
      </p>}
    {actions.error && !editor && <div className="trip-line trip-error trip-alert" role="alert">{actions.error}
      <button className="btn-icon" aria-label="Dismiss shopping error" onClick={() => actions.setError('')}><X size={18}/></button>
    </div>}

    {children}
    <div className="shopping-layout">
      <TripPlan recipes={cookbook.recipes} trip={trip} staples={cookbook.staples} notes={notes} actions={actions} shared={shared}/>
      <section className="shopping-groceries" aria-label="Combined grocery list">
        <div className="trip-line shopping-progress">
          <div aria-live="polite"><h2>{remaining} to buy</h2><span>{purchased.length} purchased · {atHome.length} set aside</span></div>
          <div className="shopping-export-actions">
            <button className="text-button" aria-label="Copy list" title="Copy list" disabled={!rows.length} onClick={() => void copyList()}><Copy size={17}/>Copy list</button>
            <button className="btn-icon" aria-label="Print shopping list" title="Print shopping list" disabled={!rows.length} onClick={() => window.print()}><Printer size={19}/></button>
          </div>
        </div>
        {!!rows.length && <progress className="shopping-progress-bar" aria-label="Shopping progress" max={rows.length} value={rows.length-remaining}/>}
        {!shared && trip.selections.some(s => notes[s.recipeId]) && <p className="trip-hint">Copy and print include your shopping notes.</p>}
        {copy === 'copied' && <span className="trip-hint" role="status">Shopping list copied to clipboard.</span>}
        {copy === 'manual' && <div className="trip-fields shopping-copy-fallback">
          <div className="trip-line"><span>Select and copy the remaining list.</span><button className="btn-icon" aria-label="Close copy list" onClick={() => setCopy('idle')}><X size={17}/></button></div>
          <textarea aria-label="Shopping list text" readOnly value={plainText} onFocus={event => event.currentTarget.select()} rows={7}/>
        </div>}

        <div className="grocery-tools">
          <label className="trip-search"><Search size={18}/><input type="search" aria-label="Search groceries" value={query} placeholder="Search groceries" onChange={e => setQuery(e.target.value)}/></label>
          <button className="btn btn-primary" aria-label="Add grocery" onClick={() => editManual('new')}><Plus size={20}/><span>Add grocery</span></button>
          {!!rows.length && <select aria-label="Filter by department" value={department} onChange={e => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {departments.filter(d => d === department || rows.some(row => row.department === d)).map(d =>
              <option value={d} key={d}>{d} ({outstanding.filter(row => row.department === d).length} left)</option>)}
          </select>}
          {filtered && <button className="text-button" onClick={clearFilters}>Show all</button>}
        </div>
        {[...drafts].map(([key, draft]) => {
          const row = rows.find(candidate => candidate.key === key);
          if (row && !row.mark.hidden && filter(row)) return null;
          return <div className="grocery-detail" key={key}>
            <p className="trip-error" role="alert">Unsaved edits for {draft.original.name}. {!row ? 'This grocery was removed or renamed.' :
              row.mark.hidden ? 'This purchase is hidden. Reset the checklist to review it.' : 'This grocery is outside the current filters.'}</p>
            <p>{draftSummary(draft.original, draft)}</p>
            <div className="trip-line">
              {row && !row.mark.hidden && <button className="text-button" onClick={clearFilters}>Show grocery</button>}
              <button className="text-button" onClick={() => updateDraft(key)}>Discard draft</button>
            </div>
          </div>;
        })}
        {!rows.length ? <section className="shopping-empty card">
          <ShoppingBasket size={36} strokeWidth={1.5}/>
          <h2>What’s on the menu?</h2>
          <p>Add a grocery above, or choose recipes and staples to fill your basket.</p>
          <a className="text-button" href="#/">Explore your cookbook</a>
        </section> : <>
          {!outstanding.some(filter) && <div className="shopping-all-done">
            {filtered ? <p>No outstanding items match these filters.</p> : <><CheckCheck size={24}/><h2>Nothing left to buy.</h2></>}
          </div>}
          {departments.map(name => group(name, outstanding.filter(row => row.department === name)))}
          {group('Purchased', purchased.filter(row => !row.mark.hidden))}
          {!!purchased.length && <div className="shopping-list-actions trip-line">
            <button className="text-button" disabled={hidden.length === purchased.length} onClick={() => void actions.bulk(false)}>Clear purchased</button>
            <button className="text-button" onClick={() => void actions.bulk(true)}><RotateCcw size={15}/> Reset checklist</button>
          </div>}
          {!!hidden.length && <p className="shopping-hidden-note">{hidden.length} purchased and hidden. Reset the checklist to bring them back.</p>}
          {group('Set aside', atHome)}
        </>}
      </section>
    </div>
    {last && <div className="trip-undo trip-line" role="status"><span>Purchased {last.name}</span><button onClick={() => void toggle(last)}>Undo</button></div>}
    {added && <div className="trip-undo trip-line" role="status"><span>Added {added.name}</span>
      {filtered && <button onClick={() => { clearFilters(); setAdded(undefined); }}>Clear filters</button>}
    </div>}
    {editor && <GroceryEditor item={editor === 'new' ? undefined : editor} actions={actions} shared={shared} close={saved => {
      if (saved && editor === 'new') { setAdded(saved); setUndo(''); }
      setEditor(undefined); actions.setError('');
    }}/>}
    <pre className="trip-print">{plainText}</pre>
  </div>;
}
