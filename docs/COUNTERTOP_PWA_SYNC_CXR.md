# Countertop PWA and synchronization CxR

December 4, 2026 · Countertop 0.2.0 · Working tree on `main` at `a8ef50577fb2`

**The primary acceptance scenario passed.** A signed-in PC imported a recipe with nested ingredients and additional metadata. An independent mobile Chrome context already had the household cookie from the Workout path. Opening its library displayed the recipe automatically. The test compared the entire saved document, edited it through Countertop’s existing replacement-import flow, and compared the complete result on the open PC. Neither device needed the Sync button or connection setup.

## Implementation

| Area | Behavior |
| --- | --- |
| Installation and offline access | The manifest, launch URL and service worker use `/apps/recipes/`. The app supplies 192px and 512px Countertop icons, a maskable icon and touch-icon links. Settings exposes the native installation prompt when available. The worker caches the packaged shell, fonts and bundled images. IndexedDB supplies saved recipe content offline. |
| Release identification | The footer shows the running package version and Git commit. Each sync pass fetches the canonical release marker with caching disabled. The client checks the app, base path, full commit and running JS entry. An unavailable or mismatched marker holds uploads and downloads. The packer independently verifies the build’s commit and file inventory. |
| Safe updates | **Reload to update** downloads and activates the worker on request. The requesting tab checks its editors and storage writes again before reloading. Other tabs keep their open editors. The outbox, Space binding, cooking clocks and timers remain in their existing stores. Auth, exchange and release-check responses stay outside the worker cache. |
| Household discovery | The existing password-only session and owner/app/Space binding take precedence. A new device can create the first shared Household using Countertop’s existing deterministic ID. With multiple active shared Spaces it probes the recipe streams with empty change lists and fresh cursors. One established stream selects the cookbook. Ambiguity opens a chooser. |
| Initial reconciliation | A transaction saves the pre-merge cookbook, staged records, pending operations and raw Countertop device entries before reconciling. Settings can export those recovery copies. Matching recipes link, new eligible recipes synchronize, and different same-ID versions enter review. Recipes previously marked device-only retain that choice. |
| Ongoing sync | Recipe saves, opted-in reminder edits, startup, return, reconnect and visible polling trigger sync. A short follow-up pull covers a phone opening while the PC upload is still in flight. Manual Sync, pause/resume, pending counts, last success and per-record conflict review are available. Full restores and replacement service history retain their recovery review. |

The implementation adapts Workout Companion’s release check, discovery, reconciliation, foreground polling and user-requested update patterns from `ba1bd1e`. Countertop continues to exchange only `recipe` and consented `shopping-note` writes. Cooking sessions, timers, favorites, preferences, ingredient checks, shopping lists and dinner timing remain device-local. [Sync engine](../src/sync/engine.ts) · [Space discovery](../src/sync/space.ts) · [Release check](../src/pwa/release.ts) · [Update handling](../src/pwa/PwaStatus.tsx)

## Verification

| Check | Result |
| --- | --- |
| TypeScript, Vitest, production build | Passed. All 93 tests across 11 test files passed. |
| Deployment package | Passed. The existing receiver validator accepted all 42 files. Static preview and packaged release markers agreed. |
| Linux deployment verification | Passed. All 11 release tests, restricted-account provisioning smoke and systemd unit verification succeeded. Tests used disposable directories and loopback SSH. |
| Packaged HTTPS browser suites | Passed. Release smoke and all five regression suites covered cooking, shopping, imports, backups, notes, offline reopening, worker scope, API exclusion and 56 responsive view checks. |
| Personal Sync Service | Passed against the compiled sibling service and disposable SQLite databases. Coverage included the automatic round trip, household creation, established and ambiguous Spaces, password-only reauthentication, pending operation replay, lost-response retry, pause, conflicts with unrelated uploads, recovery copies, pagination and multi-tab operation. |
| Installation and upgrade | Chrome installed, launched standalone and uninstalled the app in disposable desktop and Pixel 7 emulation profiles. A two-build upgrade retained the same pending operation IDs, device identity, pause and running timer. A pending import blocked reload. A sibling tab retained its unsaved reminder. Both stale and unavailable release markers prevented recipe exchange. |

The real-service suite can be repeated with `pnpm build` followed by `node scripts/browser-sync.mjs`. It requires the built sibling PSS repository, its runtime dependencies, Python 3 and a full Chrome or Chromium browser. The repository’s GitHub Actions workflow continues to verify the packaged site independently. [Browser integration suite](../scripts/browser-sync.mjs) · [Deployment workflow](../.github/workflows/ci-deploy.yml)

The local review ZIP has SHA-256 `159fb7d3959b6bf26f48aa11f858631c4c144a79a0a65ac355eef33289bfef64`. Linux receiver checks ran in Ubuntu WSL. Browser checks used installed Chrome on Windows against loopback HTTPS and PSS fixtures.

## Remaining limitations and release state

- Mobile verification used Chromium device emulation. Physical iOS Home Screen and Android launcher behavior, including how each OS partitions session cookies, still need device QA.
- The client uses the release marker served by the existing atomic deployment. During a publish, the receiver exposes the candidate while its public health probe runs and restores the prior marker on failure. The static URL cannot distinguish that interval from a completed deployment.
- A suspended or closed browser can retain a local edit until it runs again. An already-open receiving device polls about once per minute. External recipe images require network access unless the browser already has them.
- The local review build embeds the checkout’s current HEAD. CI will embed the approved commit when it builds the release. Production traffic, a live deployment and real household data were outside this verification.

The changes are uncommitted on `main`. The production URL and existing deployment workflow are preserved. This work required no PSS changes or Droplet configuration changes.

**Suggested commit message**  
`feat(recipes): add installable PWA and automatic household sync`
