import { useLayoutEffect, useSyncExternalStore } from 'react';

let blockers = 0;
const listeners = new Set<() => void>();
function changed() { listeners.forEach(listener => listener()); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const canReload = () => blockers === 0;
export const useCanReload = () => useSyncExternalStore(subscribe, canReload);
export function holdReload() {
  blockers++;
  changed();
  return () => { blockers--; changed(); };
}
export function useReloadGuard(active: boolean) {
  useLayoutEffect(() => active ? holdReload() : undefined, [active]);
}
