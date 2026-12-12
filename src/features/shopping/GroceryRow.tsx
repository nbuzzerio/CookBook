import { useState, type FormEvent } from 'react';
import { Check, ChevronDown, ChevronUp, House, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { amountText } from '../../domain/scaling';
import { departments, type Department, type ManualItem, type Trip, type TripRow } from '../../domain/trip';
import { draftConflict, fieldsFor, makeDraft, reviewDraft, type AdjustmentDraft, type AdjustmentFields } from './adjustmentDraft';
import type { TripActions } from './actions';

type Props = {
  row: TripRow;
  trip: Trip;
  actions: TripActions;
  toggle: (row: TripRow) => void;
  editManual: (item: ManualItem) => void;
  draft?: AdjustmentDraft;
  updateDraft: (key: string, draft?: AdjustmentDraft) => void;
};

function AdditionalItem({ item, trip, actions, editManual }: Pick<Props, 'trip' | 'actions' | 'editManual'> & { item: ManualItem }) {
  const { name, quantity } = item;
  return <div className="trip-line manual-controls">
    {quantity !== undefined && <div className="shopping-stepper">
      <button aria-label={`Decrease ${name} quantity`} disabled={quantity <= 1 && !actions.busy}
        onClick={() => void actions.stepManual(item.id, -1)}><Minus size={16}/></button>
      <output>{amountText(quantity, item.unit)}</output>
      <button aria-label={`Increase ${name} quantity`} disabled={quantity + 1 > 1e6 && !actions.busy}
        onClick={() => void actions.stepManual(item.id, 1)}><Plus size={16}/></button>
    </div>}
    <button className="btn-icon" aria-label={`Edit ${name}`} onClick={() => editManual(item)}><Pencil size={18}/></button>
    <button className="btn-icon" aria-label={`Remove ${name} addition`} onClick={() => {
      if (confirm(`Remove this manual addition of ${name}?`)) void actions.edit({ manual: trip.manual.filter(m => m.id !== item.id) });
    }}><Trash2 size={18}/></button>
  </div>;
}

export function draftSummary(row: TripRow, draft?: AdjustmentDraft) {
  const { available, covered, buy, department } = fieldsFor(row, draft);
  const unit = row.unit && ' ' + row.unit;
  const total = amountText(row.quantity, row.unit, row.quantityText);
  return [department, total && 'Needed ' + total, covered && 'Enough at home',
    available && 'Available ' + available + unit, buy && 'Buy ' + buy + unit]
    .filter(Boolean).join(' · ');
}

function Adjustments({ row, actions, draft, updateDraft }: Pick<Props, 'row' | 'actions' | 'draft' | 'updateDraft'>) {
  const { mark, unit, quantity } = row;
  const { available, buy, covered, department } = fieldsFor(row, draft);
  const conflict = draft && draftConflict(row, draft);
  function change(patch: Partial<AdjustmentFields>) {
    updateDraft(row.key, makeDraft(row, { ...draft?.edits, ...patch }));
  }
  if (draft && conflict) return <div className="trip-fields adjustments">
    <p className="trip-error" role="alert">{conflict.reason} Review your unsaved edits for {row.name}.</p>
    <p><strong>Saved</strong> · {draftSummary(row)}</p>
    <p><strong>Your draft</strong> · {draftSummary(draft.original, draft)}</p>
    <div className="trip-line">
      {conflict.canReuse && <button className="btn btn-secondary" onClick={() => updateDraft(row.key, reviewDraft(row, draft))}>Edit my draft</button>}
      <button className="text-button" onClick={() => updateDraft(row.key)}>Discard draft</button>
    </div>
  </div>;
  const suggested = quantity === undefined ? '' : amountText(covered ? 0 : Math.max(0, quantity - Number(available)), unit);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await actions.mark(row, {
      department: department === row.department ? mark.department : department,
      available: available && !covered ? Number(available) : undefined,
      buy: buy && !covered ? Number(buy) : undefined,
      covered, review: false,
    })) updateDraft(row.key);
  }
  async function restore() {
    if (await actions.mark(row, { available: undefined, buy: undefined, covered: false, review: false })) updateDraft(row.key);
  }
  return <form className="trip-fields adjustments" onSubmit={submit}>
    <label>Department<select value={department} disabled={actions.busy} onChange={e => change({ department: e.target.value as Department })}>
      {departments.map(name => <option key={name}>{name}</option>)}
    </select></label>
    <label className="trip-check"><input type="checkbox" checked={covered} disabled={actions.busy} onChange={e => change({ covered: e.target.checked })}/>I have enough at home</label>
    {quantity !== undefined && !covered && <>
      <div className="trip-pair">
        <label>Available{unit && ` (${unit})`}<input type="number" inputMode="decimal" step="any" min={0} max={1e15} placeholder="0" value={available} disabled={actions.busy} onChange={e => change({ available: e.target.value })} /></label>
        <label>Buy instead{unit && ` (${unit})`}<input type="number" inputMode="decimal" step="any" min={0} max={1e15} placeholder="Suggested" value={buy} disabled={actions.busy} onChange={e => change({ buy: e.target.value })} /></label>
      </div>
      <p>Suggested purchase <strong>{suggested}</strong>{buy && ' · Custom amount replaces the suggestion.'}</p>
    </>}
    <div className="trip-line">
      <button className="btn btn-primary" disabled={actions.busy}>{mark.review ? 'Confirm amounts' : 'Apply changes'}</button>
      <button type="button" className="text-button" disabled={actions.busy} onClick={restore}>Restore suggestion</button>
    </div>
  </form>;
}

export function GroceryRow({ row, trip, actions, toggle, editManual, draft, updateDraft }: Props) {
  const [expanded, setExpanded] = useState(() => !!draft && !!makeDraft(row, draft.edits));
  const { mark, name, contributions, quantity, unit } = row;
  const total = amountText(quantity, unit, row.quantityText);
  const withRecipes = contributions.filter(c => c.recipeId);
  const withManual = contributions.filter(c => c.manualId);
  const subtotal = (sources: typeof contributions) => amountText(sources.reduce((sum, c) => sum + (c.quantity ?? 0), 0), unit);
  return <li className={mark.purchased ? 'is-checked' : undefined}>
    <div className="grocery-line">
      <label className="shopping-item">
        {row.atHome ? <House size={23}/> : <>
          <input type="checkbox" checked={!!mark.purchased} onChange={() => toggle(row)} />
          <span className="shopping-checkbox" aria-hidden="true">{mark.purchased && <Check size={18}/>}</span>
        </>}
        <span className="shopping-item-content">
          <span className="shopping-item-main">
            <span className="shopping-item-name">{name}</span>
            <strong className="shopping-item-amount">{row.atHome ? total : row.amount}</strong>
          </span>
          {row.preparation && <span className="shopping-item-notes">{row.preparation}</span>}
          {row.optional && <span className="shopping-item-notes">Optional</span>}
          {draft && !expanded && <strong className="trip-error">Unsaved edits · Review</strong>}
          {mark.review && <strong className="trip-error">Amount changed · Review</strong>}
          {!mark.review && !row.atHome && (mark.buy !== undefined || mark.available !== undefined) && <span className="shopping-item-notes">Adjusted · {total} needed</span>}
        </span>
      </label>
      <button className="btn-icon" aria-expanded={expanded} aria-label={`Details for ${name}`} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronUp size={20}/> : <ChevronDown size={20}/>}
      </button>
    </div>
    {expanded && <div className="grocery-detail">
      {mark.review && <p className="trip-error">The requirement changed. Check the new amount and reapply any pantry or purchase changes.</p>}
      <div className="trip-line"><strong>Total needed</strong><strong>{total || 'As requested'}</strong></div>
      {quantity !== undefined && withRecipes.length > 0 && withManual.length > 0 && <p>Recipes {subtotal(withRecipes)} · Additional {subtotal(withManual)}</p>}
      {contributions.map(source => {
        const manual = trip.manual.find(item => item.id === source.manualId);
        return <div className="trip-source" key={source.manualId ?? source.recipeId + '/' + source.ingredientId}>
          <div className="trip-line"><span>{manual ? 'Manual addition' : source.name}</span><span>{source.amount}</span></div>
          {manual && <AdditionalItem item={manual} trip={trip} actions={actions} editManual={editManual}/>}
        </div>;
      })}
      <Adjustments row={row} actions={actions} draft={draft} updateDraft={updateDraft}/>
    </div>}
  </li>;
}
