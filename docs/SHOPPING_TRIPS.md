# Countertop shopping trips

Implementation and release qualification · December 12, 2026

**Verified locally** with the packaged PWA, independent browser profiles, the compiled Personal Sync Service (PSS) and disposable SQLite data. No deployment, production household access, production migration, commit or push. Update the service and both clients before testing household trips on real devices. Private trips work independently.

## Release findings

The first shopping-trip build was preserved locally for comparison. All reproductions used disposable state and loopback origins.

| Confirmed behavior before correction | Correction and regression coverage |
| --- | --- |
| A second IndexedDB connection held a conflicting write transaction during six taps on three groceries. Only one purchase survived instead of two. Whole-trip comparisons rejected later taps, and pending saves disabled quantity buttons. | [Rapid edits](../src/features/shopping/rapidEdits.ts) run in tap order. A repeated toggle or step uses its own committed result. Independent checks use the current trip after comparing the affected row, including contributions, amounts and marks. A changed target, recipe, library, restore generation or trip blocks the save. Existing transactional reconciliation, validation and sync checks still run. |
| Alternating serving increases on meatloaf and ziti initially lost the ziti step because both changed Garlic. The linked recipe page could also save a preference before the trip write succeeded. | Consecutive quantity edits can advance together across this screen's confirmed writes. Typed servings show a pending state. Linked preferences and purchase confirmations follow successful writes. An injected abort leaves the earlier value visible, reports failure and stops dependent repeats. A different grocery can still save. |
| In two 344px tabs an unrelated addition kept the draft, while a changed amount, department move, purchase or removal lost it. | The shopping page holds edited fields by trip and grocery. Incoming untouched fields can update. Conflicting amounts, departments, purchases or demand show the saved value and draft for review. Reusing a compatible draft requires an explicit choice and a separate save. A removed or replaced source, different unit or previous trip cannot receive stale amounts. |
| A direct timing URL and an already-open timeline used a replacement recipe despite the hidden shopping link. Deletion silently reduced a two-recipe dinner to one. | The link and route now use [the same selection check](../src/features/dinner/menu.ts). A mismatch blocks the entire schedule before suggesting a time or computing events. Review the list and explicitly refresh or remove the affected selection. The saved serving time survives. |
| An older client retained a valid household trip as an unsupported record and advanced its cursor. After upgrade the warning remained even when sync had nothing left to download. | During the existing recovery-backed migration, the client recognizes only a valid matching cached record or tombstone with the old format warning, an active matching household, and no competing local choice or pending acknowledgement. It leaves the private trip active. Ambiguous or invalid copies stay available for review. |

## Safe deployment order

1. Review the PSS shopping changes alongside the concurrent Calendar changes in the two shared source files. Preserve both applications' checks. Back up the service and the devices' cookbooks before rollout.
2. Release PSS first. Check the authenticated recipes capability and ordinary recipe exchange in a test Space. This change uses the existing schema 003.
3. Update Countertop on the PC and each phone, including installed copies. Finish pending saves, close old tabs, activate the new worker and verify private selections, checks and reminders on each device.
4. Exercise sharing in a test household before creating a real shared trip. Creation requires consent and opening the shared copy on another device is a separate choice. If PSS rolls back, retain the browser data, restore the capable service and sync to resume queued work.

### Mixed-version checks

[The compatibility script](../scripts/browser-trip-versions.mjs) builds archived Countertop `6c667e0` and PSS `22e5074` next to the current builds without switching either checkout. Two isolated Chrome profiles use real HTTP exchange with a disposable SQLite database.

| Pair or transition | Observed result |
| --- | --- |
| New client with previous PSS | A real capability 404 kept sharing unavailable. Recipes synced. Private checks and reminders stayed local. |
| Previous client with new PSS, before sharing | Downloaded the recipe, saved personal servings, a private reminder and checked and hidden items without a review. |
| Previous client after sharing | Kept an export-only unsupported copy. Further recipe exchange succeeded and the household document was unchanged. |
| Upgrade in the same browser profile | Kept the device, Space, recipes, reminder, servings, two purchases and one hidden flag. The cached household trip opened separately without an upload. |
| Service rollback and recovery | The pending trip operation stayed local while support was absent. The restored service accepted the original operation ID. |

## Physical-phone acceptance

Use a test household on a real phone. Browser emulation covered layout and interaction only.

- [ ] Install and reopen from the home screen. Check sign-in, scrolling, touch targets and the keyboard on the Galaxy Z Fold cover and inner screens.
- [ ] Offline, tap several groceries quickly, toggle one twice, undo a purchase and step quantities and servings. Reopen after saving and check totals and progress.
- [ ] Leave pantry, purchase and department edits open. Sync an unrelated PC change, then a conflicting one. Verify retention, review and explicit save or discard.
- [ ] Open dinner timing. Replace or remove a selected recipe on the PC, accept the change and check both the open timeline and a direct link. Refresh the shopping selection to resume.
- [ ] Suspend and resume with poor signal. Reconnect both devices, compare checks and totals, verify reminder privacy and finish the test trip.

## Remaining limitations

Unsubmitted adjustments are in memory on the shopping page. They survive incoming updates and block an automatic worker reload while open. Navigation away, a manual refresh or OS termination can lose them. A conflicting change can still require a retry or explicit review. Timing compares saved shopping fields (identity, name, yield, portions and ingredients). Cooking instructions and events alone are outside that snapshot. The 64 KiB shared-record ceiling still applies. Physical-device acceptance and deployment remain outstanding.

## Owner exercise

Use a test household Space for the sharing steps. Back up the cookbook first and close older tabs during the upgrade.

- [ ] On the PC, open **Shopping list → Recipes & staples**. Choose Mushroom Meatloaf Dinner for 6 and Spinach & Mushroom Baked Ziti for 12.
- [ ] Expand Garlic. Expect **8½ cloves** from 1½ and 1 for the two meatloaf components, plus 6 for ziti. Enter 1.5 available and apply. Expect 7 to buy. Set **Buy instead** to 9 and confirm 9 appears on the list.
- [ ] Add 1 cup of milk, eggs and 2 rolls of paper towels. Save the towels as a private staple. Correct their department to Household supplies. Mark a seasoning as already at home. Check that the purchase list omits it.
- [ ] Remove the meatloaf from this trip. Milk goes from 1⅜ cups to **1 cup**, the towels remain, and garlic reopens for review at **6 cloves**. Check the source recipe is still in the library.
- [ ] Once the supporting releases are available, sign in separately on both devices. On the PC choose **Trip options → Share trip** and read the consent prompt. On the phone choose **Sync → Shopping list → Open household trip**. Verify the staple collection and personal notes stayed private.
- [ ] On the phone filter by department, search, check off eggs, undo and check again. Add a forgotten grocery, change its quantity and reopen the app. Check off milk on the PC before the phone syncs. After both reconnect and sync, confirm both checks and additions remain.
- [ ] Finish the household trip. Confirm the original private list is separate. Start a new private trip and add the saved towels again. Check the preferred quantity, recipes, notes and cooking progress.

## Findings at the starting revision

The clean CookBook checkout was on `main` at `6c667e0`, package 0.2.0. The history includes the original MVP, the November household integration at `89cf2df` and December PWA/release gating. Reviewed the repository guides and the read-only overview, decisions CT-001 through CT-007, open work and standalone context under `D:\AI_Archive\Projects\Applications\Countertop`.

The page already supported multiple recipes via detail pages, per-recipe servings, grouped checkboxes, hiding and resetting purchased groceries, reminder text, copy, print and dinner timing. IndexedDB stored the library, reminders, sync state and recovery copies. Two versioned localStorage keys held recipe IDs with servings and arrays of checked/hidden completion strings. The original sync contract exchanged recipes and separately opted-in reminders. The shopping list was device-local. No failure of the owner's deployed instance was established.

| Reproduction | Cause and change |
| --- | --- |
| Check Yellow onion in the 12-serving meatloaf. On the recipe page change to 13 then back to 12. Returning to Shopping showed the obsolete check. | Reconciliation ran only while the shopping component was mounted. Every trip edit now validates the prior work inside the save. |
| Delete the selected meatloaf from the library. The original plan and checks became empty. | Local deletion filtered the selection and aggregation skipped missing recipes. Saved ingredient snapshots now survive missing, deleted or replaced recipes. |
| Give two ingredients one shopping identity and unit but different preparation and optionality. The old fixture displayed a mandatory combined row. Swapping optionality left its completion key unchanged. | The old JSON key used lowercased shopping identity, aliased unit, numeric/text kind and text suffix. It pooled preparation strings and used an all-optional flag. New groups preserve those distinctions. |

The first two failures were reproduced in a fresh 344px Chrome profile against the original build. The third is retained in `src/domain/trip.test.ts`. Old checks did invalidate when quantities changed on the mounted page. The original 93 tests covered scaling, alias-based aggregation, identity and exact checklist keys, backup validation, cooking, notes and existing sync behavior. Existing browser tests even expected an empty list after deletion. Manual groceries, pantry arithmetic, conversion across units, household trips and a shopping-first mobile layout were missing capabilities.

## Resulting behavior

- One private trip per cookbook and an optional independent household trip per shared Space. Each has a UUID, recipe selections, manual additions with distinct UUIDs and row state. The chosen view survives reload. Switching, sharing and restoring keep the private list separate. Creating a new private trip or finishing the household trip requires confirmation and archives a recovery copy.
- A selection contains the recipe ID and name, original and selected servings, and a closed projection of original ingredient fields. Every edit scales these originals with `scaleIngredient`. Recipe-page portions continue to update a matching private selection. Updating a shared trip from a recipe takes an explicit action. A changed source offers **Use current ingredients**. While missing or changed, the saved ingredients remain usable and dinner timing is withheld for the whole menu.
- The page puts the outstanding count, search, department filter and quick entry above the shopping rows. Details show original contributions, additional demand, amounts and corrections. Purchased items move to their own section with immediate undo or individual reversal. **Clear purchased** hides them. **Reset checklist** restores checks to outstanding without clearing pantry choices. **Set aside** is separate. Copy and print always use all outstanding purchases, regardless of filters. The private version includes personal shopping reminders and the household version uses only shared reminders.
- A staple saves a separate private template with its amount and preferred department. Adding it makes a new manual source. Changing the trip item leaves the template alone. A saved staple can be forgotten and resaved.
- `aggregateDemands` in [groceries.ts](../src/domain/groceries.ts) takes scaled demands with source IDs. Numeric grouping uses authored identity, name, preparation, optionality and compatible units. Manual names have to match both the name and normalized key. Supported conversions stay within oz/lb, g/kg, US tsp/tbsp/cup, and ml/L. Counts and like contextual units remain independent of other measures. No density, cross-system or package-size assumption. Text, numeric suffixes, ranges and unsupported units stay separate with the source wording.
- Suggested purchase is total numeric demand minus availability in the display unit, floored at zero. An explicit purchase replaces the suggestion. Qualitative rows allow full availability without subtraction. Changed demand clears obsolete adjustments and completion, retains a matching department override and flags review. A change to a purchased target reopens it. Old quantities cannot revive a stale check.
- Future meal components, participant portions or substitutions can emit additional scaled `Demand` entries with stable source identifiers before aggregation. Update the source projection, backup and shared schema when introducing such selections. The shopping row, department and pantry logic need no dietary rules. Meal variants, inventory tracking, recurring purchases, store layouts, analytics and allergy assurances are outside this implementation.

## Persistence and privacy

The first migration from localStorage keeps the verified raw copy. Existing IndexedDB cookbooks upgrade once under the restore lock. The trip and recovery copy commit together. Parked Spaces upgrade with their own entries on return. The previous localStorage values remain recovery evidence. Existing-library upgrade rotates the local storage generation to block older mounted editors. A full localStorage quota can prevent that rotation and causes a warning to close old tabs.

Exact historical checks and hidden flags map to their sources. Mixed, ambiguous, missing, corrupt or partial entries produce a warning and retain the originals in **Advanced sync settings → Download recovery copies**. Recovering those originals is manual. Stale trip saves and edits to changed manual items are rejected. Saves use the existing revision, IndexedDB transaction, restore checks and peer notifications.

[Backup format](backup-format.md) describes version 2, with a 16 MiB file limit and the previous 2 MiB recipe limit. Version 1 imports still work. Household copies from a backup open as private alternatives under Trip options. Existing queues stay bound to their Space and enter review during restore reconciliation. The restore journal, paused clocks, private reminder behavior and recipe-only exports remain in place.

## Personal Sync Service changes

The service checkout started clean on `main` at `22e5074`. The new authenticated `GET /api/v1/apps/recipes/capabilities` advertises `{"shoppingTrip":1}`. The client requires support, an authenticated, current-release connection to an active shared Space, and explicit consent to create a shared trip. A 404 suppresses sharing and holds trip writes while normal recipe exchange continues. The service uses household authentication. Personal Spaces do not provide a separate private cross-device account.

The additive `recipes` kind `shopping-trip` uses record ID `active`, schema 1 and a fresh trip UUID for each lifecycle. The service validates allowed fields, IDs, bounds, source uniqueness and active shared Space access. The client also checks derived row references and compatible adjustments. The existing 64 KiB compact payload limit, 1 MiB request limit, 32-operation batch limit, authorization, CSRF, revision checks, retries, tombstones and cursors remain. Oversized trips stay local. An oversized shared edit fails visibly and leaves the last valid trip intact. No SQL schema or production changes.

Sharing includes selected recipe names, IDs, servings, ingredient snapshots, manual additions, departments, pantry and purchase choices, hidden flags, reviews and checks. The trip contains no instructions, recipe extensions, private reminders, private trip, staple collection, favorites, cooking checks, sessions, timers, dinner schedule or preferences. Existing whole-recipe sync and reminder consent continue independently. Adding a staple to a shared list publishes that grocery alone.

An offline edit preserves the exact base of its queued operation. The in-flight head keeps its UUID and a waiting successor carries the latest draft. On revision conflict, [mergeTrip.ts](../src/sync/mergeTrip.ts) compares both descendants to their common ancestor by recipe ID, manual UUID and row key, then verifies affected demand. Independent changes combine and retry against the current revision. Incompatible edits, deletion versus modification, and finish or replacement conflicts preserve both copies for explicit review. Choosing a whole version saves a recovery copy. Finishing writes a tombstone. Sharing again requires fresh consent. Uploads can wait for the app to reopen, and an already-open receiver can wait for its next poll or manual Sync.

The PSS integration guide now distinguishes the **16 MiB full cookbook backup file** from the **64 KiB shared-trip payload** measured as compact UTF-8 JSON. During qualification the only service edit was the correction in `docs/APP_INTEGRATION_READINESS.md`. The trip validator, shared-Space guard and Calendar code were inspected and left intact.

## Verification

Windows PowerShell, Node 24.18.0, pnpm 11.9.0 and installed Chrome. Commands below ran in CookBook unless indicated. The original and final builds both emitted Zod annotation and bundle size warnings. The main JS chunk was 531.80 kB at the original revision, 568.91 kB before qualification and 576.88 kB in the final build, minified. CookBook has no lint script. The service has a lint check.

| Command | Result |
| --- | --- |
| `pnpm.cmd typecheck` | Passed before and after. |
| `pnpm.cmd test` | 93/93 at the original revision, 131/131 before qualification and **147/147 in 18 files** in the final run. Includes domain, static component rendering, backup, migration, persistence, cooking, timing, sync and replay. |
| `pnpm.cmd build` | Production build and offline cache generation passed before and after. |
| `pnpm.cmd preview --port 4190 --strictPort` | Served the release candidate on loopback. A frozen build on 4189 supplied the pre-correction comparison. |
| `node scripts/browser-smoke.mjs` | Passed library, import/export, shopping, cooking, offline and 56 responsive checks. |
| `node scripts/browser-edge-cases.mjs` | Passed changed quantities, retained deleted recipe requirements, timer and storage failures. |
| `node scripts/browser-stretch.mjs` | Passed cooking tools, dinner timing, recipe export and print isolation. |
| `node scripts/browser-shopping-notes.mjs` | Passed personal notes, safe text, replacement, removal, copy, print and responsive behavior. |
| `node scripts/browser-backup.mjs` | Passed full export, restore, checked/hidden progress, timers, rollback, damaged journals and reset. |
| `node scripts/browser-trips.mjs` | Passed the two-recipe fixture, pantry and extra demand, search, department filtering and correction, touch, purchased/undo, reload, private staples, stale tab, replacement, and copy/print. Widths 320, 344, 390, 600, 768, 884 and 1280 CSS pixels. |
| `node scripts/browser-trip-migration.mjs` | Passed an injected upgrade abort and retry, generation change, unmapped and hidden keys, raw recovery export, pending queue preservation, version 1 restore and version 2 private copies. |
| `node scripts/browser-trip-rapid.mjs` | Passed delayed writes, independent checks, repeated toggles, undo, manual quantities, overlapping recipe demands, typed portions, aborted writes and competing tabs. |
| `node scripts/browser-trip-timing.mjs` | Passed direct navigation, replacement and deletion during display, reload, saved time and recovery after review. |
| `node scripts/browser-trip-versions.mjs` | Passed all five mixed-version paths above against compiled archived and current builds. |
| `node scripts/browser-sync.mjs` | Passed packaged PWA, desktop and mobile emulation installs, session reuse, release guards, consent, metadata, retries, conflicts, restore, pagination, scope and multi-tab checks against the actual compiled service. Runs `browser-trip-sync.mjs` within its fixture, including compatible and conflicting drafts, removal and household completion, and live timing changes. |
| PSS · `pnpm.cmd verify` and `pnpm.cmd exec vitest run --dir tests` | TypeScript, ESLint, production build, artifact verification and repeated migration passed. The default discovery included two ignored Calendar scratch trees (302 tests overall). The separate top-level run passed **104/104 in 8 files**, including four concurrent Calendar tests. |
| Both · `git diff --check` | Passed. CookBook printed Windows line-ending notices. |

For the nine standalone preview suites, set `$env:COUNTERTOP_URL='http://127.0.0.1:4190/apps/recipes/'` first. The sync and mixed-version suites run their own disposable servers and databases using the sibling service's compiled output. The two-device test exercised a simulated 404 only for the capability check, with real recipe exchange. It then restored the real endpoint, cancelled and confirmed sharing, verified the wire payload, and disconnected both profiles. One bought milk and added paper towels, the other bought eggs and added dish soap. The phone reloaded offline. A real version conflict merged both additions and checks. Divergent towel quantities and a late addition against a completed trip went to review. The test verified the late item was still in recovery after accepting deletion.

One repeat of the packaged sync suite reached the five-second restore preview timeout after the shopping checks had passed. The original assertion showed only the staging phase, so the cause was inconclusive. All profiles share one loopback address. The fixture now paces its larger scenarios using the service's reported request budget. Restore must reach preview with no sync issue within the same 15-second allowance used by the other sync checks. The assertions for unchanged server records, private reminders and pending work remain in place. The final run had 20 requests left after shopping, waited about 25 seconds for the next window and passed through restore and session recovery. Service limits are unchanged.

Initial Vite sandbox path access failed and succeeded on approved reruns. The browser checks wait for committed state and relocated controls. The build warnings above remain. Deployment provisioning and production acceptance were not run.

## Working trees for owner review

Both repositories are on `main` with empty indexes relative to HEAD. CookBook stayed at `6c667e0`. During qualification, separate Family Calendar work advanced PSS from `22e5074` to `c08aff5`. This pass staged and committed nothing. The shopping work remains uncommitted in both repositories. Use `git status -sb` from each checkout. Checks used per-command Git directory settings and left global configuration alone. Ignored build output and local screenshots are outside the Git inventory.

### CookBook

Modified (26)

```text
README.md
docs/backup-format.md
scripts/browser-backup.mjs
scripts/browser-edge-cases.mjs
scripts/browser-shopping-notes.mjs
scripts/browser-smoke.mjs
scripts/browser-storage.mjs
scripts/browser-stretch.mjs
scripts/browser-sync.mjs
src/app/App.tsx
src/components/ServingsControl.tsx
src/domain/backup.test.ts
src/domain/backup.ts
src/domain/scaling.ts
src/domain/shopping.ts
src/features/dinner/DinnerTimeline.tsx
src/features/import-export/FullBackup.tsx
src/features/recipes/RecipeDetail.tsx
src/features/shopping/ShoppingList.tsx
src/features/shopping/shopping.css
src/storage/backup.ts
src/sync/SyncSettings.tsx
src/sync/engine.ts
src/sync/model.ts
src/sync/protocol.ts
src/sync/store.ts
```

New and untracked (26)

```text
docs/SHOPPING_TRIPS.md
scripts/browser-trip-migration.mjs
scripts/browser-trip-rapid.mjs
scripts/browser-trip-sync.mjs
scripts/browser-trip-timing.mjs
scripts/browser-trip-versions.mjs
scripts/browser-trips.mjs
src/domain/groceries.ts
src/domain/trip.test.ts
src/domain/trip.ts
src/features/dinner/DinnerTimeline.test.ts
src/features/dinner/menu.ts
src/features/shopping/GroceryEditor.tsx
src/features/shopping/GroceryRow.tsx
src/features/shopping/TripPlan.tsx
src/features/shopping/actions.ts
src/features/shopping/adjustmentDraft.test.ts
src/features/shopping/adjustmentDraft.ts
src/features/shopping/purchaseList.ts
src/features/shopping/rapidEdits.test.ts
src/features/shopping/rapidEdits.ts
src/features/shopping/tripComponents.test.ts
src/storage/tripMigration.test.ts
src/storage/tripMigration.ts
src/sync/mergeTrip.ts
src/sync/trip.test.ts
```

### Personal Sync Service

Modified for trips (7)

```text
docs/API.md
docs/APP_INTEGRATION_READINESS.md
docs/SYNC_PROTOCOL.md
src/app-records.ts
src/http/app.ts
src/sync/exchange.ts
tests/app-records.test.ts
```

The separate Calendar commit contains its validators and transitions in `src/app-records.ts` and `src/sync/exchange.ts`, plus `tests/calendar-restaurants.test.ts`. Its diff contains no shopping-trip changes. The working files remained intact. Review the seven pending Countertop files against the current service HEAD.
