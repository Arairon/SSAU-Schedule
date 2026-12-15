# Refactor plan: split the "God files"

> **STATUS: COMPLETE** (branch `refactor/god-files`). All five splits landed as
> separate commits, plus pre-flight (typecheck + CI) and the circular-dependency
> fix. Verified after every step: `tsc --noEmit` for all four apps, eslint on
> touched files (no new issues), `bun run build` / `build:bot` / `build:relay`,
> and the 22 shared date tests. Deviations from the original plan, in brief:
> menus live in one `options/menus.ts` instead of per-menu files;
> all disabled groupchat code was collected into
> `bot/options/groupchatDisabled.ts` (not silently dropped); `fromLk` was kept
> whole instead of a fetch/parse split (the fetch part is extracted and
> fixture-testable in `week/fromLkFetch.ts`); `tasks/dailyNotificationScheduling.ts`
> was split out of `dailyUpdate.ts`. Remaining follow-ups unchanged (below).

Five files of 730–1000 lines each accumulate unrelated responsibilities. The goal is
**behavior-preserving splits** down to files of ≤ ~250 lines, one commit per step,
no logic changes mixed in. Fixes discovered along the way get TODO comments, not edits.

## Principles

1. **Mechanical moves first, consolidation later.** Step 1 of every split is
   cut-and-paste + re-export. Reunifying duplicated logic (e.g. user/teacher paths)
   is a separate, later step.
2. **Public API unchanged.** Existing entry points (`schedule/requests.ts`,
   `lib/tasks.ts`, `ssau/lessons.ts`, `bot/schedule.ts`, `bot/options.ts`) stay as
   thin barrel modules so their ~10 importers don't move.
3. **Tests ride along only for pure extractions.** Where a split pulls out a pure
   function (caption building, menu rendering), add a small vitest file next to it.
   No tests are attempted for DB/scraping paths in this refactor (see test plan).
4. **Every step is independently verifiable:** `tsc --noEmit`, `eslint`, lint via
   `bun lint:*`, plus the manual smoke listed per app.

## Pre-flight (once)

- [x] Add `typecheck` scripts (`tsc --noEmit`) to all four apps and wire them into
      CI (dev/main workflows) — the refactor's main safety net while there are no tests.
- [x] Confirm CI currently runs lint/typecheck; add if missing.
- [x] Baseline: record current `git log --follow` friendly state (moves are done with
      real file moves so history follows).

## Break the circular dependency (server, before touching lessons/tasks)

Found while planning: `ssau/lessons.ts` imports `sendScheduledNotifications` from
`lib/tasks.ts`, which imports `schedule` from `schedule/requests.ts`, which imports
`updateWeekForUser` back from `ssau/lessons.ts`.

- [x] Extract "notify user(s) that week updated" from `lessons.ts` behind a small
      seam (callback/event param or a `weekNotifier.ts` module with injected sender).
      Result: `lessons.ts` no longer imports from `lib/tasks.ts`. This unblocks both
      splits.

## 1. `apps/telegram-bot/src/bot/schedule.ts` (992) → `bot/schedule/`

Do the bot first: no DB, easiest to smoke-test by hand.

Current contents: callback helpers (30–95), `sendTimetable` monolith (96–522,
~426 lines), `sendSelector` (522–538), command registration (538+).

- [x] `schedule/callbacks.ts` — `answerCallbackQueryOrReply`, `answerCallbackQueryIfPresent`.
      If `options.ts` has near-copies, note with TODO; dedupe is a later step.
- [x] `schedule/guards.ts` — `activeScheduleUpdates` map + session-timestamp guard,
      wrapped as one `withUpdateGuard(sessionKey, ctx, fn)` but **keeping both current
      mechanisms' behavior byte-identical** (two staggered guards exist on purpose or
      by accident — do not unify yet).
- [x] `schedule/caption.ts` — caption building (current-week marker, nerdStats,
      1024-char truncation). Pure → unit tests here.
- [x] `schedule/stream.ts` — Eden stream consumption: the elysia#1559 chunk unwrap,
      `state → text` mapping, temp-message updates. Isolates the workaround in one file.
- [x] `schedule/sendTimetable.ts` — remaining orchestration (~150–200 lines).
- [x] `schedule/commands.ts` — `scheduleCommands`, `initSchedule`, `sendSelector`.
- [x] `bot/schedule.ts` becomes a barrel re-exporting `initSchedule` etc.
- [x] Smoke: `/schedule`, week switch callbacks, `forceUpdate`, group-number input,
      teacher mode.

## 2. `apps/telegram-bot/src/bot/options.ts` (873) → `bot/options/`

Current contents: `updateOptionsMsg` mega-switch (24–243, one `case` per menu:
main / themes / group / notifications / notifications_daystart / proxyaccess),
`scheduleUserNotificationsUpdate` (255+), command wiring.

- [x] `options/menus/<menu>.ts` — one file per `case`, each returning
      `{ text, keyboard }` (pure, testable). Dispatcher stays in `options/index.ts`.
- [x] `options/notifications.ts` — `scheduleUserNotificationsUpdate` + related helpers.
- [x] `options/index.ts` — `openSettings`, `closeOptions`, `initOptions`, public surface.
- [x] Commented-out `groupchat` cases: delete or move verbatim into the menu file with
      a TODO — decide in the PR, don't silently drop.
- [x] Smoke: every `/options` submenu open + toggle one setting per submenu.

## 3. `apps/server/src/schedule/requests.ts` (808) → `schedule/`

Current contents: cache helpers (35–74), `updateWeekIfNeeded` (74–168),
user path `getTimetable`/`getTimetableWithImage` (175–446), image pregeneration
(446–488), group selection (488–548), teacher path (548–799), `schedule` object (799+).

- [x] `schedule/cache.ts` — `hydrateTimetableDates`, `extractCachedTimetable`,
      `updateWeekIfNeeded`, `UpdateWeekResult`.
- [x] `schedule/userRequests.ts` — user path.
- [x] `schedule/teacherRequests.ts` — teacher path + `selectGroupsToQuery`.
- [x] `schedule/pregenerate.ts` — `pregenerateImagesForUser`.
- [x] `schedule/requests.ts` → barrel composing the `schedule` object (imported by
      4 call sites — unchanged).
- [x] TODO in `userRequests.ts`: unify with teacher path (parameterized owner) —
      **separate later PR**, not during the split. Same for the
      "review which opts cannot be cached" TODO.
- [x] Smoke: `/schedule` via client + bot, teacher timetable, `?forceUpdate=1`.

## 4. `apps/server/src/ssau/lessons.ts` (837) → `ssau/week/`

Do this **after** the circular-dep fix and after `requests.ts` (its importer moves).

- [x] `week/index.ts` — `updateWeekForUser` (40–120, orchestration/decision logic) +
      `updateWeekRangeForUser`; barrel re-exported from `ssau/lessons.ts`.
- [x] `week/fromRasp.ts` — `updateWeekFromRasp` (120–354).
- [x] `week/fromLk.ts` — `updateWeekFromLk` (354–817, ~463 lines). If still >300
      after extraction: `fromLk.fetch.ts` (axios call, cookies, params) +
      `fromLk.parse.ts` (response → WeekObject, pure → unit tests with saved fixtures).
- [x] Smoke: daily `dailyupd` task run manually, `/login` → `/schedule` cold fetch.

## 5. `apps/server/src/lib/tasks.ts` (731) → `lib/tasks/`

- [x] `tasks/notifications.ts` — `ScheduledMessage`/`DbScheduledMessage` types,
      `sendScheduledNotifications`, `invalidateDaily*`, `scheduleDailyNotifications*`.
      Note for later: `MessageEntity` imported from `grammy/types` into the server app
      — candidate for `packages/contracts` or `shared`; don't fix here.
- [x] `tasks/dailyUpdate.ts` — `dailyUpdate`, `scheduleLessonChangeNotifications`.
- [x] `tasks/maintenance.ts` — `dailyCleanup`, `uploadWeekImagesWithoutTgId`.
- [x] `tasks/index.ts` — `intervaljobs`, `cronjobs` + `sleep`; imported by `index.ts`.
- [x] Comment the epoch `wasSentAt = new Date(0)` semantics (rejected = never retried)
      while moving it.
- [x] Smoke: run `dailyupd` and `/runtask` admin commands on a test DB.

## Sequencing & effort

| Order | Unit | Depends on | Est. |
|---|---|---|---|
| 0 | CI typecheck + circular-dep break | — | ~1h |
| 1 | bot `schedule.ts` | — | ~2–3h |
| 2 | bot `options.ts` | — | ~2h |
| 3 | server `requests.ts` | 0 | ~2–3h |
| 4 | server `lessons.ts` | 0, 3 | ~2–3h |
| 5 | server `tasks.ts` | 0 | ~1–2h |

One PR per unit (or small stacked PRs), each with its smoke checklist. Bot units 1–2
are independent of server work and can go in any order.

## Follow-ups explicitly out of scope here

- Unify user/teacher request paths; consolidate the double update-guard; dedupe
  callback helpers between bot modules; kill the elysia#1559 workaround; move
  `MessageEntity` to contracts; the test/fixture plan for parsers.
