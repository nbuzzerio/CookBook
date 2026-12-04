import { useSyncExternalStore } from 'react';

export const version = import.meta.env.VITE_APP_VERSION as string;
export const commit = import.meta.env.VITE_APP_COMMIT as string;
type Status = 'unchecked' | 'current' | 'outdated' | 'unavailable';
let status: Status = 'unchecked';
let checking: Promise<boolean> | undefined;
const listeners = new Set<() => void>();
export const releaseStatus = () => status;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useReleaseStatus = () => useSyncExternalStore(subscribe, releaseStatus);

async function check() {
  try {
    if (import.meta.env.DEV) status = 'current';
    else {
      const base = import.meta.env.BASE_URL;
      const response = await fetch(base + 'release.json', {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const marker = await response.json();
      const entry = new URL(import.meta.url).pathname.slice(base.length);
      if (marker?.app !== 'recipes' || marker.base !== base || typeof marker.commit !== 'string' ||
          !/^[a-f0-9]{40}$/.test(marker.commit) || !/^[a-f0-9]{64}$/.test(marker.files?.['index.html'])) throw new Error();
      status = marker.commit === commit && /^[a-f0-9]{64}$/.test(marker.files[entry]) ? 'current' : 'outdated';
    }
  } catch {
    if (status !== 'outdated') status = 'unavailable';
  }
  listeners.forEach(listener => listener());
  return status === 'current';
}
export function checkRelease() {
  checking ??= check().finally(() => { checking = undefined; });
  return checking;
}
