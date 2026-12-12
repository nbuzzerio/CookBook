import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bookmark, X } from 'lucide-react';
import { departments, manualItemSchema, type ManualItem } from '../../domain/trip';
import { useReloadGuard } from '../../pwa/reload-guard';
import type { TripActions } from './actions';

type Props = {
  item?: ManualItem;
  actions: TripActions;
  shared: boolean;
  close: (saved?: ManualItem) => void;
};

export function GroceryEditor({ item, actions, shared, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  useReloadGuard(true);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector('input')?.focus();
    return () => element.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? '').trim();
    const amount = read('amount');
    const unit = read('unit');
    const department = read('department');
    const numeric = /^-?(?:\d+\.?\d*|\.\d+)$/.test(amount);
    if (!read('name')) return setError('Enter a grocery name.');
    if (numeric && (Number(amount) <= 0 || Number(amount) > 1e6)) return setError('Enter an amount above zero and up to 1,000,000.');
    if (unit && !numeric) return setError('Use a number with a unit, or write the whole description in the quantity field.');
    const parsed = manualItemSchema.safeParse({
      id: item?.id ?? crypto.randomUUID(), name: read('name'),
      ...(numeric ? { quantity: Number(amount) } : amount ? { quantityText: amount } : {}),
      ...(unit && { unit }), ...(department && { department }),
    });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    if (await actions.grocery(parsed.data, item, fields.has('staple'))) close(parsed.data);
  }

  return <dialog className="grocery-dialog" ref={dialog} aria-labelledby="grocery-title" onCancel={() => close()}>
    <form onSubmit={submit} className="trip-fields">
      <div className="trip-line">
        <h2 id="grocery-title">{item ? 'Edit grocery' : 'Add a grocery'}</h2>
        <button type="button" className="btn-icon" aria-label="Close grocery editor" onClick={() => close()}><X size={20}/></button>
      </div>
      <p>{shared ? 'Everyone on the household trip will see this grocery.' : 'For this private trip.'} Each entry adds to the amount needed.</p>
      <label>Grocery name<input name="name" maxLength={200} required defaultValue={item?.name} placeholder="Milk, eggs, paper towels…" /></label>
      <div className="trip-pair">
        <label>Quantity or description<input name="amount" maxLength={160} defaultValue={item?.quantity ?? item?.quantityText} placeholder="2 or to taste" /></label>
        <label>Unit<input name="unit" maxLength={80} defaultValue={item?.unit} placeholder="e.g. lb" /></label>
      </div>
      <label>Department<select name="department" defaultValue={item?.department ?? ''}>
        <option value="">Automatic</option>
        {departments.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <label className="trip-check"><input name="staple" type="checkbox"/><Bookmark size={17}/>Save as a private staple</label>
      {(error || actions.error) && <p className="trip-error" role="alert">{error || actions.error}</p>}
      <button type="submit" className="btn btn-primary" disabled={actions.busy}>{item ? 'Save grocery' : 'Add item'}</button>
    </form>
  </dialog>;
}
