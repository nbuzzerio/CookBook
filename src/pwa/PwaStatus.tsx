import { useEffect, useState, useSyncExternalStore } from 'react';
import { canReload, useCanReload } from './reload-guard';
import { commit, useReleaseStatus, version } from './release';
import { run } from '../sync/engine';

interface InstallEvent extends Event { prompt(): Promise<unknown> }
let installPrompt: InstallEvent | undefined;
const installEvents = new EventTarget();
function subscribeInstall(fn: () => void) {
  installEvents.addEventListener('change', fn);
  return () => installEvents.removeEventListener('change', fn);
}
function setInstallPrompt(event?: InstallEvent) {
  installPrompt = event;
  installEvents.dispatchEvent(new Event('change'));
}
export function InstallAction() {
  const prompt = useSyncExternalStore(subscribeInstall, () => installPrompt);
  if (matchMedia('(display-mode: standalone)').matches) return null;
  if (!prompt) return <p>Use your browser’s install or Add to Home Screen action to keep Countertop on this device.</p>;
  return <button className="btn btn-secondary" onClick={() => {
    setInstallPrompt();
    void prompt.prompt().catch(() => {});
  }}>Install Countertop</button>;
}

export function registerPwa() {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    setInstallPrompt(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => setInstallPrompt());
  // Stable raster icons also work in launchers that ignore the SVG favicon.
  for (const [size, path] of [['192', 'assets/images/countertop-192.jpg'], ['512', 'assets/images/countertop-512.jpg']]) {
    const link = document.createElement('link');
    link.rel = 'apple-touch-icon';
    link.sizes.add(size + 'x' + size);
    link.href = import.meta.env.BASE_URL + path;
    document.head.append(link);
  }
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const scope = import.meta.env.BASE_URL;
    void navigator.serviceWorker.register(scope + 'sw.js', { scope, updateViaCache: 'none' }).catch(() => {});
  }
}

function waitForWorker(worker: ServiceWorker, target: ServiceWorkerState) {
  return new Promise<void>((resolve, reject) => {
    const finish = (success: boolean) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', changed);
      if (success) resolve();
      else reject(new Error('Reconnect and retry the update.'));
    };
    const changed = () => {
      if (worker.state === target || worker.state === 'activated') finish(true);
      else if (worker.state === 'redundant') finish(false);
    };
    const timer = setTimeout(() => finish(false), 30000);
    worker.addEventListener('statechange', changed);
    changed();
  });
}

export function PwaStatus() {
  const status = useReleaseStatus();
  const safe = useCanReload();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (status === 'outdated') void navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
      .then(reg => reg?.update()).catch(() => {});
  }, [status]);
  async function reload() {
    setBusy(true); setError('');
    try {
      if (!canReload() || !navigator.onLine) throw new Error('Reconnect and finish editing on this device before updating.');
      const reg = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL);
      if (reg) {
        await reg.update();
        if (reg.installing) await waitForWorker(reg.installing, 'installed');
        if (!canReload()) return;
        const worker = reg.waiting;
        if (worker) {
          worker.postMessage('activate-update');
          await waitForWorker(worker, 'activated');
        }
      }
      // Sibling tabs keep their editors. Recheck this tab after every download.
      if (canReload()) location.reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Update download failed. Please retry.'); }
    finally { setBusy(false); }
  }
  return <div className="pwa-status">
    <small title={commit}>Version {version} · Git {commit.slice(0, 12)}</small>
    {status === 'outdated' && <div role="status"><span>{safe ? 'An update is available.' : 'Finish or cancel your edits to update.'}</span>{' '}
      <button className="btn btn-secondary" disabled={!safe || busy} onClick={() => void reload()}>{busy ? 'Updating…' : 'Reload to update'}</button></div>}
    {status === 'unavailable' && <small>Release check unavailable. Sync will retry. <button className="text-button" onClick={() => void run(true, true)}>Check again</button></small>}
    {error && <small role="alert">{error}</small>}
  </div>;
}
