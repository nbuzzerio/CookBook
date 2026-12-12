import { useRef, useState } from 'react';
import { Minus, Plus, UsersRound } from 'lucide-react';

type Props = { value: number; onChange: (value: number, delta?: number) => Promise<void> };

export function ServingsControl({ value, onChange }: Props) {
  const [draft, setDraft] = useState<number>();
  const latest = useRef(0);

  // Keep the digits being typed while IndexedDB commits earlier input.
  // Ingredient math and shopping progress still use the saved value.
  async function update(next: number, delta?: number) {
    const request = ++latest.current;
    setDraft(next);
    try { await onChange(next, delta); }
    finally { if (latest.current === request) setDraft(undefined); }
  }

  const amount = draft ?? value;
  return <div className="servings-control" aria-busy={draft !== undefined}>
    <span><UsersRound size={17}/> {draft === undefined ? 'Servings' : 'Saving…'}</span>
    <div>
      <button className="btn-icon" aria-label="Decrease servings" disabled={amount <= 1}
        onClick={() => void update(Math.max(1, amount - 1), -1)}><Minus size={17}/></button>
      <label className="sr-only" htmlFor="recipe-servings">Recipe servings</label>
      <input id="recipe-servings" type="number" min="1" max="100" value={amount} onChange={event => {
        const n = Number(event.target.value);
        if (Number.isFinite(n) && n >= 1 && n <= 100) void update(n);
      }}/>
      <button className="btn-icon" aria-label="Increase servings" disabled={amount >= 100}
        onClick={() => void update(Math.min(100, amount + 1), 1)}><Plus size={17}/></button>
    </div>
  </div>;
}
