# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — start the Vite dev server (frontend only, port 5173)
- `npm run build` — production build to `dist/`
- `npm run preview` — preview the production build
- `npm test` — run the Vitest unit suite once (`npm run test:watch` for watch mode)
- `vercel dev` — run Vite **and** the `api/` serverless functions together (port 3000). Required for testing the Gemini reflection endpoint locally; `npm run dev` will 404 on `/api/*`.

**Testing:** Vitest (`vitest.config.mjs`, `node` env default, `TZ=UTC` pinned, config
kept separate from `vite.config.mjs` so the PWA plugin doesn't run in tests). Tests
are co-located as `src/**/*.test.{js,jsx}` and cover: the pure `lib/` helpers, the
sync engine's write-safety reducers (`lib/sync.js` — extracted from `useFirestore`
so the invariants are testable; the hook wires them into the live path, no parallel
copy), and the **`useUserData` hook orchestration** (`useFirestore.test.jsx` — jsdom
+ `@testing-library/react` with the Firestore SDK mocked: load gate, field-scoped
flush, snapshot-clobber protection, migrations). The `.jsx` hook test opts into
jsdom via a `// @vitest-environment jsdom` docblock. A real Firestore-emulator suite
is deferred (needs Java + firebase-tools). When you change a `lib/` helper, a sync
invariant, or the hook's write/subscribe behaviour, update its test.

**Component render tests** are supported: `vitest.config.mjs` sets `oxc: { jsx: {
runtime: 'automatic' } }` (Vite 8 transforms with Oxc; the old `esbuild.jsx` option
is ignored) so the test transform matches the app's Vite build — source
components (which never `import React`) mount under `@testing-library/react`
without a React import. Presentational components extracted from a view get a
`// @vitest-environment jsdom` render test that asserts they render and that
each interaction routes through the passed callback (see `components/muhasaba/*.test.jsx`).

There is still no linter or type-checker configured. Don't add one without asking.

**Toolchain / runtime:** Vite 8 (Rolldown + Oxc), Vitest 5, vite-plugin-pwa 2, Node **24** — `package.json` `engines.node: "24.x"` selects the Vercel runtime, and both GitHub workflows (CI, backup) use 24. firebase-admin is v14, which **removed the legacy `admin.*` namespace**: server code (`api/`, `scripts/`) uses the modular entry points (`firebase-admin/app` → `initializeApp`/`cert`/`getApps`, `/firestore` → `getFirestore`/`FieldValue`, `/auth`, `/messaging`, `/security-rules`). Configs are `.mjs` because they use ESM syntax and the project isn't `"type": "module"`. `package.json` `overrides` pins `workbox-build`'s `glob` to ^14 (clears the glob/minimatch audit findings; workbox-build only calls `globSync`) — drop it once workbox-build ships a newer glob. Firebase client is v13: its Firestore bundles `re2js` (~150 KB raw, only used by pipeline regex functions this app doesn't call), which is most of the entry chunk's growth from v10.

The **service worker is build-only**: vite-plugin-pwa compiles `src/sw.js` → `dist/sw.js` during `npm run build` (with the Workbox precache manifest injected). `npm run dev` does **not** serve it, so offline boot and background FCM pushes can't be tested against the dev server — use `npm run build && npm run preview` (or a deploy) for anything touching the SW.

## Required environment

`Copy .env.example` to `.env` and fill in `VITE_FIREBASE_*` for client auth/Firestore.

For the Gemini reflection endpoint, the **server-side** vars (`GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT` — base64-encoded service-account JSON, `GEMINI_MODEL` optional) live in `.env.local` (or directly in the shell when running `vercel dev`; on Windows the dotenv path can be flaky). They must NOT have a `VITE_` prefix or they leak into the client bundle.

For **prayer-time push notifications** (FCM), add `VITE_FIREBASE_VAPID_KEY` (client — from Firebase Console → Cloud Messaging → Web Push certificates) and `CRON_SECRET` (server — any random string; the external cron URL passes it as `?secret=`). `FIREBASE_SERVICE_ACCOUNT` is reused by the notify-prayers endpoint, so set it on Vercel too. The actual scheduler is **cron-job.org** (free), configured to GET `/api/notify-prayers?secret=<CRON_SECRET>` every minute — Vercel Hobby crons can't do per-minute granularity.

For **automated backups** (the free, no-Blaze path — see `.github/workflows/backup.yml`), add two **GitHub Actions secrets**: `FIREBASE_SERVICE_ACCOUNT` (reuse the Vercel value) and `BACKUP_PASSPHRASE` (a long random passphrase — **keep a copy in a password manager; lose it and the backups are unrecoverable**). Also set Settings → Actions → General → Workflow permissions to **Read and write** so the job can commit. The workflow runs daily, exports Firestore (`scripts/backup.mjs`), gpg-encrypts it, and commits **only** `backups/backup.json.gpg` (+ a plaintext SHA to skip no-change runs — a canonical, key-sorted hash of the DATA ONLY, written by `backup.mjs` to `_backup.json.sha`; hashing the whole file never matched because `exportedAt` changes every run). A second daily cron is a fallback for GitHub's delayed/dropped scheduled runs; it skips itself if today's snapshot commit already exists. Hardened: checkout doesn't persist the push token, the install is `npm ci --omit=dev --ignore-scripts`, and the passphrase reaches gpg on stdin (`--passphrase-fd 0`), never argv — no readable user data ever lands in the repo. **Restore:** `gpg --batch --pinentry-mode loopback --passphrase "<BACKUP_PASSPHRASE>" -d backups/backup.json.gpg > restored.json`. Run locally with `npm run backup` (needs `FIREBASE_SERVICE_ACCOUNT` in the shell).

For **error monitoring** (optional; Sentry), add `VITE_SENTRY_DSN` (client) and `SENTRY_DSN` (server, on Vercel). **Both are DSN-gated no-ops when unset** — the app runs identically without them, and the client Sentry SDK is a dynamic import that's tree-shaken out of the bundle entirely when `VITE_SENTRY_DSN` is absent. Monitoring goes through wrappers, never Sentry directly: [src/lib/monitoring.js](src/lib/monitoring.js) (client — `initMonitoring`/`setUser`/`captureError`) and [api/_monitoring.js](api/_monitoring.js) (server — `initServerMonitoring`/`captureServerException`/`flushMonitoring`; the underscore prefix keeps Vercel from routing it as a function).

## Architecture

React 18 + Vite SPA, shipped as an installable **PWA** (vite-plugin-pwa). No TypeScript, no router, no state management library, no component library. Testing is **Vitest** (unit tests for `lib/` + the sync reducers; see Commands). The one third-party UI dependency is **@dnd-kit** (core/sortable/utilities), used solely for drag-to-reorder of tasks in [src/views/GoalDetail.jsx](src/views/GoalDetail.jsx).

**Auth gates everything via [src/AuthWrapper.jsx](src/AuthWrapper.jsx).** `App` renders `<AuthWrapper>{(user) => <Planner user={user} />}</AuthWrapper>`. Until Firebase Auth resolves, nothing else mounts; `Planner` can assume `user.uid` exists. Once signed in, AuthWrapper renders **only** `children(user)` — the sticky top bar (`.auth-bar`, <1024px: brand · live status chips · theme · sign-out) is rendered by **Planner** (as a sibling *before* `.planner-root`, so the page padding doesn't inset it), because the live chips — running focus timer (tap → Focus), sync badge, "✓ Saved" flash — are Planner state. The same chips (`renderStatusChips`) also render in the desktop sidebar (`.sidebar-status`), so live state never scrolls out of view.

### Folder layout (after the Phase 3 modular refactor)

```
src/
  Planner.jsx          ← orchestrator: UI form state, navigation, derived
                         data, and view dispatch. Per-domain hooks own the
                         heavy state below.
  useFirestore.jsx     ← per-user persistence hook: user doc + muhasaba
                         subcollection, field-scoped debounced writes
  sw.js                ← the ONE service worker (app-shell precache + FCM
                         background push). Vite-processed via injectManifest.
  firebase.js, AuthWrapper.jsx, App.jsx, main.jsx, index.css

  hooks/               per-domain custom hooks (extracted from Planner)
    useVerse.js        verse-of-day fetch + localStorage cache + refresh
    usePrayer.js       Aladhan timings (Hanafi Asr) + city persistence
                       + auto-restore from settings + geolocation path
                       + mirrors today's bare-HH:MM times into
                       notifications.prayerTimes when reminders are enabled
                       (so the server cron has authoritative times to match)
                       + local timings cache, day-rollover refetch and
                       restoreFailed/retryRestore (see External APIs)
    useFocusTimer.js   dial state, the 1-second tick interval, end-of-session
                       bookkeeping (writes a focusLog entry + chime; task
                       minute/session totals derive from focusLog, so nothing
                       is written back onto the goal), reset/end-early
                       semantics, pom-duration persistence. Takes `focusLog` to
                       compute the draining ETA budget (per-DAY for habits,
                       lifetime for one-shots). Persists the live session to
                       localStorage (see Pomodoro timer)
    useGoals.js        data-only goal/task write callbacks (no UI, no confirm,
                       no navigation — those live in the consumer)
    useSavedVerses.js  save/remove/isSaved for bookmarked ayat (dedupe by
                       verseKey; the confirm wrapper stays in Planner)
    useReport.js       AI Mirror: aiLoadingDay/aiError state + auto-clear,
                       buildReportPayload, token-gated generateReport + cooldown
    usePrayerLog.js    prayer-marking rules: day attribution, window gating,
                       mark/unmark toggle (syncs the qaza ledger on retro-marks),
                       per-prayer streak
    useQaza.js         qaza ledger: the reconcile/settle/heal effect (with the
                       wipe-guard monitoring tripwires — EXACT deps preserved)
                       + pay/undo/adjust/addAll/target/excused callbacks

  contexts/            React contexts for components with large prop bags
    GoalDetailContext  exports <GoalDetailProvider> + useGoalDetail(). Planner
                       wraps the GoalDetail render with the provider; GoalDetail
                       pulls form state + write callbacks + focus indicators
                       via useGoalDetail() instead of taking 30+ explicit props.
                       Only `selected` + `goBack` remain as props (route-specific).

  lib/                 pure helpers — no React, no state
    constants.js       CATEGORIES, CAT_COLORS, PRAYERS, QUOTES, INTENTIONS,
                       FALLBACK_VERSE, DUE_PRESETS, SIN_TAGS, NIYYAH_LABELS,
                       DEFAULT_DURATIONS, PRIORITIES
    dates.js           todayStr, daysLeft, fmt, addDays, endOfYear, eachDayBetween
    ids.js             newId (crypto.randomUUID with fallback)
    goals.js           isGoalDone, pct, isRecurring, isScheduledOn, isDoneOn,
                       recurringStreak, recurringCompletionRate, oneShotTasks,
                       recurringTasks, scheduleLabel, DOW_LABELS, DOW_LONG
    muhasaba.js        emptyMuhasabaEntry, isMuhasabaFilled, canGenerateMirror, muhasabaStreak
    quran.js           Quran tracker maths: normalizeQuranGoal, quranProgress
                       (position, derived daily quota, pace, finish ETA),
                       nextQuranGoal / freshKhatm (target edits), quranSummary
    tasbih.js          tasbih counter: TASBIH_PRESETS (after-prayer 33/33/34,
                       istighfār, tahlīl, ṣalawāt, free), the session reducer
                       (tasbihTap/Undo/Reset, restoreTasbihSession) and
                       addDhikrToMuhasaba
    qaza.js            emptyQaza, qazaOwed, settleQaza, reconcileQaza,
                       payQaza/undoQaza/addQaza, qazaAfterRetroToggle,
                       addExcusedRange, paidOnDay, isExcused,
                       missedDaysForPrayer, QAZA_PRAYERS (v2 explicit ledger)
    daily.js           dayPhase, prayersToday, focusToday, muhasabaState, yesterdayDua, firstOpenTask
    stats.js           pure Mizan derivations (extracted from views/Stats.jsx's
                       inline IIFEs so the read path is unit-tested): prayerHealth,
                       voluntary, weekDigest, habitHealth, topFocusTasks, heatmap,
                       niyyahTrend, mirrorPatterns, sparklines, digestRows +
                       fmtPct/fmtPctDelta/fmtMinsDelta/fmtRange. Date-window fns
                       take an optional `now = new Date()` for deterministic tests;
                       digestRows returns `iconName` strings (view maps → <Icon>).
                       prayerHealth rates over TRACKED days only (see Stats note)
    goalStats.js       pure per-goal derivations (extracted from views/GoalDetail.jsx):
                       focusRhythm (7/30-day windows + 14-day sparkline series),
                       goalChecksWindow (7-night muhasaba verdict strip),
                       lastActivityLabel. Each takes an optional `today` for tests.
    ramadan.js         Hijri date + Ramadan mode (offline, Intl Umm al-Qura
                       + settings.hijriOffset): hijriFor, hijriLabel,
                       ramadanDay, ramadanStatus (ramadan/eve/eid), isTarawihNight,
                       fastPhase (suhoor/fasting/after), normalizeHijriOffset
    focus.js           getFocusSeconds, getBreakSeconds, fmtTime, fmtMins,
                       focusStreakDays, STREAK_MILESTONES, minsForDay,
                       parseDuration, durationInputValue (last three moved
                       out of views/Pomodoro.jsx)
    audio.js           getAudioCtx, playTimerSound (Web Audio chime)
    notifications.js   FCM client: isNotificationsSupported, isIosNeedsInstall,
                       currentPermission, requestPermissionAndToken (full
                       opt-in flow → returns { token, timezone }),
                       attachForegroundHandler (bridges onMessage → SW
                       showNotification so foreground pushes still display)
    styles.js          gold (JS const), goldA(pct), tintA(color, pct),
                       goldLight, goldWashGradient, ON_PRAYER_COLOR (fixed dark
                       ink for text on a solid PRAYER_COLORS fill — white
                       fails contrast on 4 of 5 swatches),
                       S object (S.card/goldCard/pill/tab/filterBtn)

  components/          shared presentation
    EmptyState, ProgressBar, GoalCard, Modal
    DailyPanels.jsx    MorningPanel + EveningPanel (the Dashboard daily loop)
    CelebrationToast   fixed-position top toast (goal-complete / focus-streak /
                       muhasaba-streak variants; latest wins)
    TasbihCounter.jsx  full-screen dhikr counter overlay (lazy; Planner owns
                       it). See Tasbih counter below.
    QazaLedger.jsx     the whole qaza feature UI (hero summary + make-up
                       progress, per-prayer rows/stepper, completion
                       projection, backlog estimator + excused-days modals).
                       Rendered by the Prayer view; all writes via props.
    goal-form/         TypeToggle, CategoryTiles, DueChips, NiyyahChips
    focus/             SessionBanner (session-complete celebration + note),
                       TodayStrip (daily-goal readout + 7-day bars). Both
                       presentational, moved out of views/Pomodoro.jsx.
    muhasaba/          the Muhasaba view's sections, extracted from
                       views/Muhasaba.jsx (Phase 5): MirrorContent (AI report
                       renderer + reportPreviewText), Section + Collapsible
                       (layout wrappers), DuaVerdict, GoalChecks, and the five
                       pillars FaraidSection / ManhiyatSection / GhaflahSection /
                       NiyyahSection / ShukrSection, plus QuranTracker (the
                       Quran dialog) and PageStepper (− N + counter). Each takes `entry` + the
                       specific updater callbacks as props; the view owns the
                       state. Render-tested (see Testing).

  views/               one file per tab
    Dashboard, GoalsList, GoalAdd, GoalDetail, Prayer, Pomodoro, Muhasaba, Stats

api/
  gemini-report.js     Vercel serverless function: verifies Firebase ID token,
                       proxies to Gemini, returns the candid-reflection text.
  notify-prayers.js    Vercel serverless function: invoked every minute by
                       cron-job.org, scans users with prayer reminders
                       enabled and sends FCM pushes when prayer-time matches
                       (±1 min window) in the user's local timezone. Gated
                       by ?secret=CRON_SECRET. Prunes dead FCM tokens.

public/
  manifest.webmanifest       PWA manifest (gold-and-dark Aakhirah branding).
                             Hand-authored; vite-plugin-pwa is set
                             `manifest: false` so it won't clobber this.
  favicon.ico, icon.svg      App icons (precached + listed in includeAssets).
```

(Historical note: FCM used to live in a separate `public/firebase-messaging-sw.js`
registered with config on the query string. That file is gone — its job moved
into `src/sw.js`. See the PWA / service worker section below.)

**Stats is a spiritual dashboard, not just productivity.** The top two sections are **Prayer Health** (per-prayer 30-day grid + completion % + this-month total + qaza balance — the % is `done / (done + missed)`: days before tracking began (earlier of `qaza.startDate` and the first fard log), `excused` days (same `isExcused` rule as the qaza settle pass) and today's not-yet-prayed prayers are neutral cells, not misses; under 7 tracked days the header reads "tracking since …") and **Habit Health** (per-recurring-task streak + 30-day rate across all active goals). Productivity sections — focus heatmap, niyyah trend, mirror patterns, per-goal sparklines, top focus tasks, recent sessions — follow below. When adding new sections, default to spiritual signals before productivity ones.

### Where state lives

**[Planner.jsx](src/Planner.jsx) is the orchestrator.** It owns Firestore subscription (via `useUserData`), UI-only state (current view, search/filter, form drafts, navigation), derived data (`visibleGoals`, `lastActivityByGoal`, daily-loop summaries), and the view dispatch. The heavy domain state lives in **per-domain hooks** under [src/hooks/](src/hooks):

- **useVerse** — verse fetch, cache, refresh
- **usePrayer** — Aladhan timings, city persistence, geolocation
- **useFocusTimer** — dial state, tick interval, session bookkeeping
- **useGoals** — pure goal/task write callbacks (no UI side-effects)
- **useSavedVerses** — bookmarked-ayah save/remove/isSaved (dedupe by verseKey)
- **useReport** — AI Mirror state + payload build + token-gated generateReport
- **usePrayerLog** — prayer marking rules (attribution, gating, toggle, streak)
- **useQaza** — qaza reconcile/settle/heal effect + make-up/backlog/excused callbacks

**Views are pure presentation.** They receive data + callbacks as props and never reach into Firestore directly. Each view is **`React.lazy`-loaded** (a single `<Suspense>` wraps the view dispatch in `Planner`), so a new view is code-split automatically — keep them default-exported. `firebase/messaging` is likewise dynamically imported (loads only for push users). When adding a new write path, prefer extending the relevant hook over growing Planner. The Planner-level functions for goals (`addGoal`, `addTask`, `removeTask`, `deleteGoal`, `saveNotes`, etc.) are thin wrappers that wire `useGoals` callbacks to local form state + confirms + navigation — keep that pattern.

### Firestore data shape

User data lives at `users/{uid}` — a main document plus the `muhasaba` subcollection — all managed by the `useUserData` hook in [src/useFirestore.jsx](src/useFirestore.jsx). The main doc holds seven fields; `muhasaba` is sharded (see its entry below):

- `goals` — **sharded to the `users/{uid}/goals/{goalId}` subcollection** (one doc per goal), no longer an inline field. `useUserData` still exposes it as the same array and `updateGoals` still takes a whole-array updater — the hook diffs by goal `id` (reusing `diffFocusIds`) to write/delete just the changed goal docs, on its own debounce timer + load gate (`goalsLoadedRef` / `pendingGoalIdsRef` / `goalsTimerRef`). Each goal `{ id, createdAt, title, type, category, due, notes, intention, completedAt, tasks[] }`. **`createdAt` (epoch ms) is the sort key** — subcollection docs load unordered, so `reconcileGoalsSnapshot` sorts **oldest-first** (ascending, unlike focusLog's newest-first) to preserve insertion order for the Muhasaba goal-check list + sort tiebreaks; set by `addGoal` and back-stamped on migration (`stampGoalsForMigration`, ascending `base+i`). Same seed→write→clear-inline migration as focusLog (`goalsMigratedRef`), gated on a SERVER snapshot. Per-goal docs mean concurrent edits to *different* goals no longer clobber, and the 1 MB user-doc limit no longer applies. **Two task flavours in the same `tasks[]` array** (see helpers in [src/lib/goals.js](src/lib/goals.js)):
   - **One-shot task**: `{ id, text, priority, eta, done }`. Standard task — flips `done` once, gates goal completion via the auto-complete check ("all one-shots done → set completedAt"). **A task's logged minutes and session count are NOT stored on the task** — they derive from `focusLog` (the single source of truth) via `focusStatsByTask` / `taskLoggedMins` in [src/lib/goalStats.js](src/lib/goalStats.js). (Legacy `sessions`/`totalTime` fields may linger on old docs; they're ignored.) So deleting a focusLog entry reverses its credit automatically — no counter to adjust — and the "Logged" tile can't drift from the rhythm sparkline.
   - **Recurring task (habit)**: `{ id, text, priority, eta, recurring: { type: "daily" | "weekly", days?: [0..6] }, completions: ["YYYY-MM-DD", ...] }`. Doesn't have a permanent `done`; today's tick comes from `completions.includes(todayStr())`. Weekly tasks use JS day-of-week (0=Sun…6=Sat); the classical Sunnah-fasting cadence is `{ type: "weekly", days: [1, 4] }`. Habits never gate goal completion and don't count in `pct()` — they're tracked via per-task streak and 30-day completion rate instead (habit-only goals show `habitGoalRate` — mean 30-day consistency — in the progress ring/bar in place of a permanent 0%).
- `prayerLog: { [Prayer]: ["YYYY-MM-DD", ...] }` — per-prayer day arrays. Besides the five fard and `Tahajjud`, Ramadan mode adds two keys of the same shape: `Fast` (`FAST_KEY` — a fasted day, attributed to the day itself, never window-gated) and `Tarawih` (`TARAWIH` — night-crossing like Isha, gated on Isha). Neither is in `QAZA_PRAYERS`, so the qaza ledger ignores both.
- `focusLog` — **sharded to the `users/{uid}/focusLog/{entryId}` subcollection** (one doc per session), no longer an inline field and **no longer capped** (the old `.slice(0, 100)` silently dropped the oldest sessions — gone). `useUserData` still exposes it as the same newest-first `focusLog[]` array and `updateFocusLog` still takes a whole-array updater — the hook diffs by entry `id` to write/delete just the changed docs, on its own debounce timer + load gate (`focusLoadedRef` / `pendingFocusIdsRef` / `focusTimerRef`). Entry shape: `{ id, taskId, goalId, mins, at, day, createdAt, note? }`. `createdAt` (epoch ms) is the **sort key** — subcollection docs load unordered, so the hook sorts by it to reconstruct newest-first (the only ordering any consumer relies on is Stats' "recent sessions" `slice(0,10)`); it's an internal key, not shown to the user (displayed time is `at`/`day`). Migrated legacy entries get a synthetic `createdAt` that preserves their prior array order, and a **deterministic** synthetic `id` when missing (`legacy-<day>-<at>-<i>` — never `Date.now()`/uuid, so a retry overwrites the same doc instead of duplicating). Same seed→write→clear-inline migration as muhasaba (`focusMigratedRef`), and **gated on a SERVER snapshot** (see muhasaba). **Reads load the whole collection** — fine now, but the natural future optimization is a recent-N limit + lazy "load older".
- `settings: { prayerCity, prayerCountry, prayerLat, prayerLng, prayerMethod, prayerSchool, jamaahTimes, pomDurations, theme, dailyFocusGoalMins, qazaDailyTarget, hijriOffset, quranGoal }` (`quranGoal` — the Quran tracker target, null until set; see Quran tracker below. `hijriOffset` — moon-sighting adjustment −2..+2 days applied to the Umm al-Qura Hijri date; drives the header date and when Ramadan mode switches on/off; default 0. `qazaDailyTarget` — makeups/day, drives the qaza completion projection; default 5. `prayerMethod`/`prayerSchool` — Aladhan calc method + Asr madhab, default `2`/`1` = ISNA + Hanafi; see External APIs. `jamaahTimes` — optional per-prayer mosque congregation times `{ [Prayer]: "HH:MM" }`; where set they override the Aladhan start as the moment the focus timer counts down to — see [src/lib/jamaah.js](src/lib/jamaah.js). Purely additive; does NOT affect prayer marking or window gating)
- `muhasaba` — **sharded to the `users/{uid}/muhasaba/{day}` subcollection** (one doc per `"YYYY-MM-DD"`), no longer an inline field on the user doc. `useUserData` still exposes it to the app as the same day-keyed map `{ "YYYY-MM-DD": entry }` (aggregated from the subcollection) and `updateMuhasaba` still takes a whole-map updater — the hook diffs which day(s) changed and writes just those docs, on its own debounce timer + load gate (`muhasabaLoadedRef` / `pendingMuhasabaDaysRef` / `muhasabaTimerRef`), independent of the main-doc write machinery. Legacy inline `muhasaba` is migrated into the subcollection **once** on load (seed-from-inline → write each day → clear inline last; idempotent, retries on failure via `muhasabaMigratedRef`). **The migration runs only on a SERVER snapshot** (`gateOpenForDoc(fromCache) === false`) — a stale *cached* snapshot must not trigger it, or an offline device could resurrect a peer's cleared inline data over their subcollection docs (the same account-wipe class the write gate prevents). Each `entry` includes `quranRead` (pages of Quran read that day — a number, the tracker's daily count), `quranPages` (older free-text field, now the tracker's optional "what did I read" note), `dhikr`, `dhikrCount` (dhikr counted on the tasbih counter that day — a running total; any count also ticks `dhikr`), `makeupNote, repentText, sinTags, ghaflahNote, niyyahRating, bestDeed, shukr[3], duaTomorrow, duaCheck: { status, note }, relations: { [slug]: note }, tawbah: { stopped, resolved, restored }, goalChecks: { [goalId]: "yes" | "partial" | "no" }, updatedAt, aiReport`. **Continuity / depth fields** added on top of the original five-pillar set:
   - `duaCheck` — tonight's verdict on **yesterday's** du'a (status ∈ honoured/partial/missed/null). Closes the previous day's commitment loop.
   - `relations` — map keyed by relation slug (see `RELATION_OPTIONS` in `lib/muhasaba.js`: allah, parents, spouse, children, family, neighbour, colleague, friend, stranger, self). Key present = user marked that relation as owing attention tonight; value is their free-text repair plan.
   - `tawbah` — three booleans the user affirms when they've named a sin: `stopped` (not ongoing), `resolved` (won't return), `restored` (repair done or no human right owed). The 4th classical condition (regret) is implicit in writing `repentText` at all.
   - `goalChecks` — per-active-goal nightly self-verdict, keyed by `goal.id` with values `"yes" | "partial" | "no"`. The most accurate goal-progress signal (more honest than focus minutes).
- `qaza: { version: 2, startDate, lastSettledDate, owed: { Fajr…Isha }, paidTotal: { Fajr…Isha }, paidLog: { "YYYY-MM-DD": { Fajr… } }, settledLogged: { Fajr…Isha }, excused: [{ from, to, reason }] }` — qaza ledger. **Owed is an EXPLICIT STORED counter, not derived** (v2 — see [src/lib/qaza.js](src/lib/qaza.js)). A once-per-day **settle pass** (`settleQaza`) materialises missed prayers into `owed`: it walks every day from `lastSettledDate+1` to **yesterday** and adds +1 per fard prayer not in `prayerLog[p]` (skipping `excused` days), then advances `lastSettledDate`. **Today is never settled** — today's prayers stay *pending* (markable all day) until it rolls over. This decouples "did I log it" from "do I owe a makeup": a logging lapse no longer manufactures qaza mid-day, and overpayment is impossible. `paidTotal` is the lifetime makeup count; `paidLog` (whose zeroed keys are KEPT at 0, never deleted — `setDoc({merge:true})` deep-merges maps, so a key deleted locally survives on the server and an undone makeup would resurrect on reload) is the per-day breakdown powering "N made up today" (`paidOnDay(qaza, day)`) and scoping the undo (−) button to **today's** makeups only. **Invariants (the counter-bug guard):** `owed` is stored as a **signed net** (misses − makeups) and **clamped only at read** — `qazaOwed` floors at 0 for display, `qazaOwedRaw` (which every mutator reads/writes) keeps the signed value so each decrement has an exact inverse. Previously mutators clamped the stored counter at 0, which destroyed information and let an inverse op "restore" a swallowed decrement as phantom debt (e.g. pay→retro-mark→undo). `payQaza` is a no-op when nothing is effectively owed; `undoQaza` only reverses a makeup logged today. `addQaza(prayer, n)` adds to the net. Retro-marking a settled day via the 7-day tracker adjusts owed through `qazaAfterRetroToggle` (wired into `togglePrayerLogOnDay`); `addExcusedRange` un-counts already-settled days that become excused. **Reconciliation** (`reconcileQaza`) seeds/migrates(v1→v2)/settles in one idempotent pass, run from `Planner` gated on the `loaded` flag from `useUserData` (NOT `loading`). Three settle/seed safeguards: (1) `settleQaza` **refuses to settle when `prayerLog` is empty but the ledger has history** (`prayerLogIsEmpty && qazaHasHistory` — the "have ledger, lost prayerLog" stale-load signature; it returns the same ref WITHOUT advancing `lastSettledDate` so the days settle correctly once real data arrives, and `settleWouldSkip` lets Planner emit a monitoring signal); (2) `reconcileQaza` **refuses to SEED a fresh `emptyQaza` when the ledger is empty/startDate-less but `prayerLog` has history** (the mirror "lost ledger, still have prayerLog" signature — the recurring account-wipe: a stale/offline/old-code load hands reconcile nothing, and fabricating `emptyQaza(startDate=today)` would merge-write a blank ledger over the real one; instead it returns the input unchanged so `updateQaza`'s same-ref no-op skips the write, and `reconcileSuppressedSeed` lets Planner emit a `qaza-wipe-averted` monitoring signal). A genuinely-new account (empty prayerLog) still seeds; a qaza-less established user seeds lazily via `addQaza`. (3) `reconcileQaza` treats a **version-less but v2-shaped doc as v2** (`looksLikeV2`) so a partial/corrupt write can't be mis-migrated and have its `owed` regressed. `startDate` is seeded to today on first launch so pre-existing gaps don't spawn a wall of qaza. (4) **Monotonic self-heal for late-arriving marks** (`healOwedFromLog`, run as the final step of `reconcileQaza`): settle is a one-way ratchet — once a day settles, a mark that lands in `prayerLog` *afterwards* (a delayed sync, a restore/backfill, a cross-device merge, or any retro-mark past the 7-day `qazaAfterRetroToggle` window) would never walk `owed` back down. `settledLogged` records, per prayer, how many settle-window days were logged *at settle time*; the heal compares that to the window's currently-logged count and, **for each prayer with MORE logged now, decrements `owed` by the surplus** (advancing `settledLogged` to match). It **only ever reduces `owed`** — a negative divergence (empty/stale load, or a UI unmark already handled by `qazaAfterRetroToggle`) is ignored — so it can never manufacture phantom debt. **Backlog is preserved exactly**: `windowLoggedCounts` spans only `[startDate, lastSettledDate]`, so pre-startDate debt added via `addQaza`/`addQazaAll` is never in scope. A ledger predating the field gets a **baseline seed** (`settledLogged = current window-logged counts`) on the first *trustworthy* (non-empty) reconcile, making that first heal a no-op — so it never retro-slashes an `owed` that legitimately carries backlog; only marks arriving *after* the baseline are credited. `settleQaza`/`qazaAfterRetroToggle`/`addExcusedRange`/`removeExcusedRange` all keep `settledLogged` in lockstep with `owed` so the heal stays neutral on their changes. **Prayer-tab UI:** a **backlog estimator** (years/months/days → per-prayer count, added to all five via `addQazaAll`) seeds a historical debt; each tile's number is tap-to-edit for per-prayer bulk correction (`adjustQaza`); a **completion projection** ("at N/day → cleared ~<month>") reads `settings.qazaDailyTarget`. An **excused-days manager** (date range + reason: menstruation/post-natal/travel/illness/unconsciousness) adds/removes `excused` ranges via `addExcusedRange` / `removeExcusedRange` — settle skips excused days, add un-counts already-settled ones, remove re-counts them.
- `savedVerses[]` — bookmarked ayat from the verse-of-day card; `{ id, verseKey, arabic, translation, url, savedAt }`. De-duped by `verseKey` (the reducer guard is the dedupe — re-saving returns the same array ref → no write). **Delta-lane** field: save → `arrayUnion(entry)`, remove → `arrayRemove(entry)`. Because `arrayUnion` appends server-side, array order is no longer newest-first — **sort by `savedAt` desc at render** (Dashboard does this).
- `notifications` — prayer-reminder push config. Shape: `{ prayer: { enabled, perPrayer: { Fajr, Dhuhr, Asr, Maghrib, Isha } }, fcmTokens[], timezone, prayerTimes: { date: "YYYY-MM-DD", times: { Fajr: "05:23", ... } }, lastSentAt: { "YYYY-MM-DD_Fajr": ISO, ... } }`. `prayer.perPrayer` gates the cron per prayer (it skips only `perPrayer[p] === false`) and is now surfaced in the RemindersPanel as five per-prayer on/off chips (all default on). **Split ownership:** the client writes ONLY its own sub-fields (`prayer`/`timezone`/`prayerTimes` via nested-map merge, `fcmTokens` via `arrayUnion` of the *added* token only — see `pickClientOwnedNotifications` + the delta-lane `updateNotifications`); `lastSentAt` and token *pruning* are server-owned (`api/notify-prayers.js` admin writes). The on-load token refresh goes through **`mergeRefreshedToken(prev, {token, timezone})`** (pure, in `lib/sync.js`): it arrayUnions a genuinely-new token AND rewrites `timezone` whenever it has drifted (e.g. the user travelled), returning the same ref when nothing changed. The prior path only wrote on a new token, so an established device kept a stale timezone and the cron fired its reminders at the wrong local wall-clock time. This stops the old client/server clobber where a client flush of the whole `notifications` object overwrote the server's freshly-pruned tokens / dedup stamps. `fcmTokens[]` is multi-device (each browser/PWA install gets its own); the server endpoint prunes tokens that FCM reports as unregistered. `prayerTimes` is written by `usePrayer` when the client fetches today's timings **and** by the server cron itself: `notify-prayers` now computes times from the user's stored location (`settings.prayerLat/prayerLng`, else `prayerCity/prayerCountry`) via Aladhan when the cached `prayerTimes` is missing/stale, and writes the result back as `{ date, tz, times }` (the cron matches reminders on the **location's** clock — `prayerTimes.tz`, falling back to the device `notifications.timezone` — so a traveller's phone zone can't shift them; see `api/_prayer.js` for the pure helpers, and the per-tick fetch memo). **This makes reminders self-healing** — they no longer require the user to have opened the app today. `lastSentAt` is keyed by `${userLocalDate}_${prayer}` and is GC'd to today's keys on each successful push. Server still skips a user only if there's **neither** fresh times **nor** a resolvable location (can't compute) — better a missed reminder than a wrong-time push.

The hook subscribes via `onSnapshot` (one listener on the user doc, plus subcollection listeners for `muhasaba` and `focusLog`) and keeps `latest*Ref` mirrors of every field. **There are now TWO client write lanes** (the split is the durability fix for the silent-write-loss / stale-cache-clobber class):

1. **Delta lane (immediate, ungated)** — `prayerLog`, `savedVerses`, `settings`, `notifications`. A pure reducer in `lib/sync.js` diffs `prev→next` into a Firebase-free **descriptor** (`prayerLogDelta` / `savedVersesDelta` / `settingsDelta` via `mapMergeDelta` / the `notifications` projection); the hook's `materialize()` turns it into `arrayUnion`/`arrayRemove`/`increment`/nested-map-merge sentinels and fires `setDoc(..., { merge: true })` **synchronously, ungated, and NOT dirty-tracked** (`writeDelta`). Because these ops are idempotent and merge-safe, they can't clobber a stale cache or a concurrent device, so they need neither the load gate nor debounce — Firestore's offline queue persists them and latency compensation folds them into every later snapshot. **This is why a prayer tap survives a refresh even when the server was never reached** (the old whole-object gated write silently dropped it). Must stay synchronous with the state update (no debounce) since the field is no longer dirty-tracked. **Deletions don't propagate on this lane** — `mapMergeDelta` only walks keys present in `next`, so to clear a map key write it as `null` (e.g. clearing a jamāʿah time sets `jamaahTimes[p] = null`; readers treat null as unset).

2. **Whole-object lane (debounced, gated)** — **`qaza` only** now (a structured ledger whose settle/reconcile pass needs the gate). Debounced `setDoc(..., { merge: true })` (`WRITE_DEBOUNCE_MS`, 500ms). A `loadedRef` gates `save()` (and `muhasabaLoadedRef` / `focusLoadedRef` / `goalsLoadedRef` gate the subcollection flushes) — **no write fires until a SERVER snapshot returns** (`gateOpenForDoc`/`gateOpenForCollection` open only on `fromCache === false`). This still prevents the whole-object clobber (empty-initial or stale-cache flush over newer server data — the recurring account-wipe). `dirtyRef` + `applyField`'s dirty-skip protect `qaza` both directions. `goals` moved to the **subcollection lane** (per-doc, like muhasaba/focusLog — see the goals data-shape entry).

**Pre-gate edits on the subcollection lane (goals / focusLog / muhasaba)** are kept, not dropped. An edit made while the gate is closed (rendering from cache, server not yet reached) records the key's cached value as its **base** (`notePreGateBases`, first edit wins) and is journaled to localStorage under `aakhirah_pregate_v1_${uid}` (`[key, base, local]` per kind) so it survives a reload. On the first SERVER snapshot, `settlePreGate` → `resolvePreGateEdits` (pure, `lib/sync.js`) does a 3-way check per key: server still `deepEqual`s the base → the local edit is kept and flushed; server changed meanwhile (another device) → **the server wins**, the edit is dropped and a `pregate-conflict` monitoring event fires. Each subscription effect calls `restoreJournal` first; the `flush*Now` functions stay gated. (Previously, reconcile ran with `loaded=false` and silently discarded these edits — and the unload flush could bypass the gate.)

**Silent loss is now surfaced**, not hidden: `deriveConnBadge` (pure) drives a single header badge from `{loading, loaded, online, serverTimedOut, syncState}`. `online` tracks `navigator.onLine`; a **server watchdog** (`SERVER_WATCHDOG_MS`, ~8s) flips `serverTimedOut` when the app has rendered from cache but no SERVER snapshot arrived — the exact stalled-Listen-channel condition. The badge shows offline / "can't reach server — saved locally" / saving / not-saved, and the delta-lane copy is truthful because those fields persist to the offline queue even while `!loaded`. **The positive counterpart** is a brief header "✓ Saved" flash — a *transient* confirmation, NOT a persistent badge. Planner watches `syncState` and shows it for ~2.5s only on a real save completion (the `"saving" → "synced"` transition), gated by `!connBadge` so it never overlaps the alarm/"Saving…" states, then clears itself — reassurance the moment a change lands, without cluttering every page. (An earlier version anchored a relative "✓ Saved · <when>" label to *load time* with a 30s ticker; that counted upward forever — "32m ago" — reading as staleness rather than reassurance, so it was replaced with the save-anchored flash.) This is display-only; it never touches the write machinery.

**When adding a new top-level field:** if it's additive/high-churn (arrays, counters, independent sub-fields), put it on the **delta lane** (a `*Delta` reducer in `lib/sync.js` + `writeDelta`, no `dirtyRef`). For an entity collection that grows (goals, sessions, entries), prefer the **subcollection lane** (per-doc diff/flush/migration, like goals/muhasaba/focusLog). The whole-object lane (state + `latest*Ref` + `dirtyRef` flag + a line in `buildDirtyPayload`) is now used only by `qaza`; reserve it for a small structured field that genuinely needs the gated read-modify-write.

`Planner.jsx` wraps each setter in an `apply*Update(updaterOrValue)` callback that accepts either a value or a functional updater `(prev) => next`. **Always go through `applyGoalsUpdate` / `applyPrayerLogUpdate` / `applyFocusLogUpdate` / `applyMuhasabaUpdate` / `applyQazaUpdate` / `applySavedVersesUpdate`** — calling the raw `update*` directly bypasses the functional-updater pattern.

### Pomodoro timer

The focus timer (`pomMode` = `"focus"` | `"break"`) runs off a single `setInterval` in a `useEffect`. When a focus session completes: appends to `focusLog` (the only write — task minute/session totals derive from focusLog, so nothing is written back onto the goal), plays `playTimerSound("focusEnd")` (ascending C-major arpeggio, repeats once after 1.7s). `elapsedRef` tracks partial focus time so `endFocusEarly` can credit a partial session. **A completed session never marks the task done** — `SessionBanner` offers a "Mark task done" prompt (a habit "logs today"), always a user choice. Per-task `eta` overrides `pomDurations.defaultFocus` and acts as a **draining budget** (dial starts at `eta − logged`): **per-DAY for habits** (today's logged minutes, so a habit's budget doesn't drain permanently), **lifetime for one-shots**. When the budget is spent, starting the task fires the `onBudgetSpent` confirm (mark-complete / log-for-today) instead of opening another block. Timer settings persist via `updateSettings({ ...userSettings, pomDurations })`. **The live session survives a reload/kill:** it's persisted to localStorage `aakhirah_focus_v1` (`parseFocusSession`/`readFocusSession` in `lib/focus.js` — validated, 7-day max age) and `useFocusTimer` seeds its state + refs from it on mount (the settings effect won't reset an active dial). Switching tasks mid-session **banks** the old task's elapsed time (≥30s) via `logFocus` instead of discarding it; re-starting the same paused task resumes. In the active task row the button opens Focus rather than re-invoking `startTaskTimer`. The PWA's `controllerchange` auto-reload ([src/App.jsx](src/App.jsx)) waits for the tab to be hidden while a session is running. When the ETA budget is spent, the confirm offers "Keep going" (`startTaskTimer(…, { force: true })`) as a secondary action — and only that for an already-done task, so a finished task is never toggled back open. **Pre-warm the AudioContext** by calling `getAudioCtx()` synchronously inside Start click handlers — browsers block programmatic audio outside of user gestures.

**Prayer-aware nudge:** while a session is running, the Pomodoro view shows a gentle, dismissible "prayer soon" banner as the next prayer's **effective time** approaches (within `NUDGE_THRESHOLD_MINS`). Effective time = the user's optional jamā'ah time (`settings.jamaahTimes[prayer]`) if set, else the Aladhan start. Pure logic in [src/lib/jamaah.js](src/lib/jamaah.js) (`nextPrayerNudge` skips prayers already prayed and any past today; recomputes each tick since `pomSeconds` re-renders the view). It **never auto-stops** the timer — the user decides — and is dismissible per prayer. The jamā'ah times are edited in the Prayer view's settings dialog (see Prayer-view layout below).

### Prayer-view layout

The Prayer tab stays one calm column: the sky/next-prayer hero, the five prayer tiles, the **7-day tracker**, then **one "Prayer settings" row**. The tracker holds the five fard, then below a hairline the night nafl: **Tahajjud** all year (with "after <last third>" under its name) and **Tarawih** in Ramadan. Nafl cells fill in their own `PRAYER_COLORS` swatch with `ON_PRAYER_COLOR` ticks, so they read as distinct from the gold fard; they never touch qaza. There is no separate voluntary card. The set-once controls (reminders, calculation method / Asr / Hijri offset, jamāʿah times) are **not** cards on the page. They sit in a `Modal` opened from that single summary row ("Reminders off · Ḥanafī Asr · 2 jamāʿah times · …"). The dialog's `onClose` must stay a stable `useCallback`, because `Modal` re-focuses its first control whenever `onClose` changes and the view re-renders every 30s. Keep new set-once prayer options inside this dialog rather than adding cards.

### Quran tracker

No new tab: Muhasaba's Fara'id Quran box is a **page counter** (`PageStepper`, writing `muhasaba[day].quranRead`), and its label line carries a one-line summary (`quranSummary`, e.g. "212/604 · 14/day ›") that opens the **`QuranTracker` dialog**: progress, the day's pages + optional note, the last 7 days as bars (same visual language as the Focus week strip), and the **user-set target** in `settings.quranGoal`:
- `{ mode: "khatm", totalPages, startPage, startDate, deadline, perDay }` — finish `totalPages` (604 = Madani mushaf; editable for other mushafs) starting from `startPage`, optionally by `deadline` (presets: By Eid via `nextEidAlFitr`, 30 / 60 days, or any date). The daily quota is derived: what was left **this morning** ÷ days left, so logging today fills the quota rather than shrinking it.
- `{ mode: "daily", perDay, … }` — a plain pages-per-day amount, no end.

Pages count toward the target from `startDate` (inclusive). `nextQuranGoal` moves `startDate` to today only when *where you are* changes (mode, total, start page); a deadline or daily-amount edit keeps the history. After a finished khatm, `freshKhatm` restarts at page 1 — from tomorrow if today's pages finished the old one. The target is written whole (every key, `null` not absent) and removed by writing `quranGoal: null`, because settings save as a merge delta. Daily pages live on the per-day muhasaba doc, so the Muhasaba day picker corrects past days. The AI Mirror payload carries `quran: { pagesToday, avgLast7, target }`.

### Tasbih counter

A full-screen overlay ([src/components/TasbihCounter.jsx](src/components/TasbihCounter.jsx), lazy-loaded, rendered by Planner on `tasbihOpen`), opened from a **Tasbih** button in the Prayer sky card's bottom-right corner (beside Mark prayed; adds no height) and from a link above Muhasaba's Dhikr box ("Tasbih ›" / "133 counted ›" — today only; a past day just shows its count). Presets and the session reducer are pure in [src/lib/tasbih.js](src/lib/tasbih.js). The live session (`{ day, presetId, step, count, done, pending }`) is device-local in localStorage `aakhirah_tasbih_v1`, so a reload resumes the count. Taps are **saved in batches**, not per tap: `pending` taps are added to `muhasaba[day].dhikrCount` (via `addDhikrToMuhasaba`, which also ticks `dhikr`) when a set finishes, on close, on `visibilitychange`→hidden / `pagehide`, and on the next open (leftovers, including yesterday's, go to their own day). Undo steps back the on-screen count; taps already saved stay saved. Feedback is **haptic only, never sound** — it's used in the masjid. The screen is kept awake (Wake Lock, where supported). The AI Mirror payload carries `muhasaba.dhikrCount`.

### Ramadan mode

Switches itself on from the Hijri date — no setting, no new tab, no extra scroll. [src/lib/ramadan.js](src/lib/ramadan.js) computes the Hijri date offline (`Intl` `islamic-umalqura`) shifted by `settings.hijriOffset` (set in the Prayer settings dialog), and that one label now feeds the header, sidebar and AI Mirror (Aladhan's Hijri string is only a fallback for engines without the calendar). Planner derives `ramadan = ramadanStatus(todayStr(), hijriOffset)` — `{kind:"ramadan", day, lastTen}` | `{kind:"eve"}` | `{kind:"eid"}` | null — and passes it down:
- **NowCard** (Dashboard): the location line becomes the fasting line ("Ramadan N · iftar HH:MM · in …", suhoor countdown before Fajr; eve/Eid lines), and on fasting days the dot row gains a sixth **Fast** dot. Same height as the rest of the year.
- **Prayer view**: from the eve of 1 Ramadan to the last day, the 7-day tracker gains a **Tarawih** row above Tahajjud. Its cells exist only on tarawih nights (`isTarawihNight` — eve of 1 Ramadan through the eve of the last day; none on Eid night), and its % is over those nights only.
- **Muhasaba**: on a Ramadan day the fard pills gain a tappable **Fast** pill (retro-logs via `togglePrayerLogOnDay`), and Tarawih joins the voluntary list on tarawih nights.
- **AI Mirror**: the payload carries `ramadan: { day, lastTen, fasted, fastsSoFar }` (null outside the month), and Tarawih in `voluntary` on tarawih nights.

Night-crossing prayers are listed once in `NIGHT_CROSSING` ([src/lib/prayer.js](src/lib/prayer.js): Isha, Tahajjud, Tarawih) — a mark before Fajr is attributed to the previous evening.

### External APIs

- **Quran.com** (`api.quran.com/api/v4/verses/random`) for the verse of the day, cached in `localStorage` under `aakhirah_votd` keyed by date, with `FALLBACK_VERSE` on failure/8s timeout.
- **Aladhan** (`api.aladhan.com/v1/timingsByCity` and `/v1/timings`) for prayer times by city or geolocation. The **calculation method + Asr madhab are user-configurable** (`settings.prayerMethod` / `settings.prayerSchool`, defaulting to `2`/`1` = ISNA + Hanafi Asr, so existing users are unchanged). The `method=…&school=…` fragment is built by `methodSchoolParam` — client copy in [src/lib/prayerConfig.js](src/lib/prayerConfig.js) (also exports `CALC_METHODS` / `ASR_SCHOOLS` for the Prayer-view picker), server copy in [api/_prayer.js](api/_prayer.js) (kept in lockstep by tests; `api/` stays self-contained). Both `usePrayer` and the `notify-prayers` cron read the user's setting; the cron's per-tick fetch memo keys on the method/school too, so users at the same location with different madhabs don't share a cached fetch. The **calculation-method picker lives in the Prayer settings dialog** (not buried in the change-location form). **Timings are cached locally** (`aakhirah_prayer_times_v1`: `{ key: prayerLocKey(loc), calc, date, tz, timings, label, hijri }`) so the Prayer tab renders instantly and offline; a stale cache is shown while a silent refetch runs. Each fetch records `timesMeta = { date, tz }` — the **location's** calendar day (`aladhanYmd` of Aladhan's `date.gregorian`) and IANA zone (`meta.timezone`). A **rollover check** (every 60s + on `visibilitychange`) refetches when `dateInTimeZone(tz)` passes `timesMeta.date` (retry every 5 min on failure), so a tab left open overnight no longer shows yesterday's times. The reminder mirror writes `notifications.prayerTimes = { date, tz, times }` only when the times are for the location's *current* day; `prayerTimesMirrorFresh` treats a missing/different `tz` as stale. `restoreFailed`/`retryRestore` surface a failed restore with no usable cache — the Prayer view shows a Retry banner and still renders the 7-day tracker (logging must never depend on the Aladhan fetch). Selected city is persisted to `settings.prayerCity` / `settings.prayerCountry` and re-fetched on load via `settingsAppliedRef`; while that restore is in flight `usePrayer` exposes `prayerRestoring` so the view shows a "restoring…" placeholder instead of flashing the empty location form, and a **failed** restore now surfaces a soft error rather than silently dropping the user on that form.
- **Gemini via `/api/gemini-report`** — Planner calls this from `generateReport(day, { force })`. The endpoint verifies the caller's Firebase ID token (no anonymous traffic, no quota burn), forwards a rich snapshot — muhasaba, prayers, focus, goals, **qaza ledger**, **goals completed on the day**, plus historical context (last-5-day muhasaba, recent du'as, niyyah trend, prayer streaks) — to Gemini with a "candid Muslim mentor" system prompt, and returns structured JSON `{ summary, pushBack?, scriptureAnchor?, tomorrow, patterns? }`. Result cached in `muhasaba[day].aiReport = { data, text?, generatedAt, model }`. **Invocation is manual only** (button click) — no auto-trigger. Manual regenerate has a **30s client-side cooldown**, backed by a **server-side rate limit** (`api/_ratelimit.js`: 5s floor + 40/day per uid, transactional, in the admin-only `aiRateLimits/{uid}` collection the client can't reset — the client cooldown is bypassable with a replayed token; this is the real guard on the Gemini bill). The Gemini call is wrapped in a **25s timeout** so a hung request returns a clean error. The Gate to generate is `canGenerateMirror(entry, day, prayerLog, focusLog)` — looser than `isMuhasabaFilled`: any muhasaba field, any prayer logged today, or any focus minutes today unlocks it. **Temperature 0.65** (lowered from 0.85) keeps prose grounded for accountability.

### Theme

`data-theme="dark|light"` on `<html>` is set by a `useEffect` watching `userSettings.theme` (default dark). [src/index.css](src/index.css) defines two palettes via `:root, [data-theme="dark"]` and `[data-theme="light"]`. **Two ways gold is referenced** in JSX:
- `"var(--gold)"` for solid colours/text — re-tints with theme
- `gold` (JS const, `#c9a84c`) imported from `lib/styles.js` for opacity concatenation like `gold + "55"` (CSS vars can't be string-concatenated)

The light gold (`#7a5810`) is intentionally darker than dark gold so opacity-tinted decorations look reasonable in both modes without rewriting every concatenation site.

### Styling conventions

- Inline `style={...}` is the norm. Reusable inline-style helpers are in `S` from `lib/styles.js`. Prefer extending `S` over inventing new ad-hoc styles.
- **Colour tokens (canonical):** neutral text/background use the **base primitives** directly — `var(--text-primary | --text-secondary | --text-muted)` and `var(--bg-primary | --bg-secondary | --bg-card)`; accents are `var(--gold)` / `var(--noor)`. The `var(--color-*-danger|warning|success)` and `var(--color-border-*)` tokens are the **semantic-state layer** (no primitive equivalent) — use them for those states. Don't reintroduce `--color-text-primary` / `--color-background-primary` (removed; they were plain aliases). `--color-background-secondary` is kept because light mode gives it a distinct value.
- **Palette colours as text → `ink()`.** `PRAYER_COLORS` / `CAT_COLORS` are *fill* colours. Used as text, most fail contrast in light mode (Dhuhr gold is 1.8:1 on cream). Rule: fills, bars, dots, strokes and tints use the raw colour; **any text or icon in a palette colour goes through `ink(color)`** from `lib/styles.js`. `ink()` maps the hex to its theme-aware `--ink-*` token and passes any other value through. Each `--ink-*` (index.css, both themes) is generated to clear 4.5:1 on card, page, secondary surface **and** the swatch's own 20% tint. `lib/styles.test.js` re-verifies every one, so adding a swatch without an ink, or retuning a surface, fails the suite. Likewise `--noor` is fill-only in light mode; text uses `--noor-ink`, which `ink("var(--noor)")` returns. The always-dark Prayer sky card is the one exception: there, lift toward its light text with a fixed `color-mix(…, #f1efe4)` instead, because theme-aware ink would go dark-on-dark.
- **Don't dim informational text with `opacity`.** It silently drops contrast below AA (muted text at 0.6 opacity is about 3.3:1). Use a quieter colour token or a dashed outline for "not done" states. `opacity` is fine for disabled controls and decorative fills.
- **Card edges:** `S.card` carries `--shadow-card-rest`, a faint highlight plus a short drop shadow, because card and page differ by only about 1.1:1 in luminance. Inputs use `--input-border` (a 1px border at ≥3:1, per WCAG 1.4.11).
- **Icons:** UI icons are SVG via `components/icons.jsx` (`<PrayerIcon>`, `<TabIcon>` — lucide-react + a custom mosque) and inline SVG in `CelebrationToast`. Don't add emoji as UI icons (they render inconsistently cross-platform); server push notifications keep emoji, which is fine for the system tray.
- Primary actions use the `.btn-primary` class (in `index.css`), not inline gold backgrounds. Keep all "Create / Save / Start" buttons consistent.
- Card padding goes through `--card-padding` token (responsive: `20px 22px` desktop, `14px 16px` mobile).
- Arabic text uses `<div className="arabic">` (Amiri font, RTL, line-height 2.1). Loaded from Google Fonts in `index.css`.

### Vercel routing quirk

[vercel.json](vercel.json)'s SPA rewrite uses a negative lookahead so `vercel dev` doesn't intercept Vite's dev assets:

```json
{ "source": "/((?!api/|@|src/|assets/|node_modules/)[^.]*)", "destination": "/" }
```

If you simplify it to `/(.*)`, `vercel dev` will swallow `/src/main.jsx` requests and the page goes blank. Production is unaffected because Vercel checks the filesystem before applying rewrites.

### PWA / service worker

**One service worker, [src/sw.js](src/sw.js), owns root scope `/` and does two jobs:** app-shell precache (offline boot) and FCM background push. They share one SW because only one can control `/`.

- **Build via [vite.config.mjs](vite.config.mjs)** with `strategies: 'injectManifest'` — `src/sw.js` is hand-authored and Workbox only injects the precache list (`self.__WB_MANIFEST`) at build time. `generateSW` mode can't express the FCM handler, so injectManifest is mandatory.
- **Firebase config is Vite-env-injected** (`import.meta.env.VITE_FIREBASE_*` inlined at build), not passed on the registration query string like the old SW. The values aren't secrets — they already ship in the client bundle.
- **`registerType: 'autoUpdate'`** — a new deploy's SW takes over on the next load with no prompt. No in-app update toast yet.
- **Old-SW cleanup**: [src/App.jsx](src/App.jsx) runs a one-shot `unregister('/firebase-messaging-sw.js')` on mount so existing users don't keep the dead FCM-only worker. Safe to remove once all installs have cycled.
- **Notification chrome lives in one place**: background pushes call `showNotification` in `src/sw.js`; foreground pushes are forwarded there by `attachForegroundHandler` in `lib/notifications.js` so both look identical. `notificationclick` only opens **relative** paths (`safeRelativePath`) to block phishing via a crafted FCM payload.
- **One-tap "Mark prayed" action**: prayer reminders carry `data.prayer`, so both display paths add a `mark-prayed` notification action. The SW can't write Firestore with the user's auth, so `notificationclick` for that action opens/focuses the app at `/?markPrayer=<Prayer>` (encodeURIComponent-guarded, always app-relative); Planner consumes the param once on boot via `parsePrayerMarkParam` ([lib/prayer.js](src/lib/prayer.js), validated against the five fard — never Sunrise), logs it idempotently (skips if already prayed), jumps to the Prayer view, and strips the param. Action buttons degrade gracefully — where a platform doesn't support them, the notification still shows and a body tap opens the app as before.

### Firestore security rules

[firestore.rules](firestore.rules): `users/{uid}/{document=**}` is read/write only for `request.auth.uid == uid`; everything else is default-deny. The `{document=**}` wildcard pre-covers the eventual muhasaba subcollection migration. Deploy with `firebase deploy --only firestore:rules` — **this is SEPARATE from the Vercel/git deploy; pushing code does NOT update rules.** **The entire data model lives under the one user doc, so this single rule is the whole authorization surface** — adding a top-level collection without a matching rule means it's denied by default (intentional). **Anti-wipe guard:** the write rule also calls `qazaStartDateNotMovingForward()` — a server-side, client-version-independent block on the recurring qaza wipe. A healthy ledger's `startDate` is an immutable anchor; the wipe overwrites it with a fresh `emptyQaza` whose startDate is *today* (strictly later), so the rule **denies only when an existing `qaza.startDate` would move forward**, and is fail-open everywhere else (create/delete/subcollection-docs/unchanged/earlier) so no legitimate write is ever blocked. This is the counterpart to the client-side `reconcileQaza` seed guard — the rule catches it even when a stale bundle runs the old client code. Admin SDK writes (backups/restores) bypass rules, so recovery is unaffected.

## Conventions worth preserving

- **IDs**: always `newId()` — don't introduce a separate scheme.
- **Stored dates**: `YYYY-MM-DD` strings via `todayStr()` / `daysLeft(due)`; `fmt()` for `DD/MM/YYYY` display. **Do date arithmetic on strings** with `addDaysToStr` (or `addDays(n)`, which is now `addDaysToStr(todayStr(), n)`). Never re-format a UTC-anchored `Date` in the local zone: that was off by a day west of UTC (and beyond UTC+12). The `TZ=UTC` test pin hides this class, so a regression test re-imports `dates.js` under `America/New_York`.
- **Prayer lists**: use `FARD_PRAYERS` (constants.js) to count or list prayers to be prayed. `PRAYERS` includes Sunrise, which is a time marker and is never logged. Don't add `Tarawih` to `VOLUNTARY_PRAYERS` — it's seasonal; views add it on tarawih nights via `isTarawihNight`.
- **focusLog**: sharded to the `users/{uid}/focusLog/{entryId}` subcollection, uncapped (was `.slice(0, 100)` on an inline field). Sort by `createdAt` for newest-first.
- **Prayer streak window**: 30 days.
- **Sharded collections**: `muhasaba` (`users/{uid}/muhasaba/{day}`), `focusLog` (`users/{uid}/focusLog/{entryId}`), and `goals` (`users/{uid}/goals/{goalId}`) all live in subcollections now — the 1 MB user-doc limit no longer applies to any, and `focusLog` is uncapped. The in-memory shapes (`muhasaba` map, newest-first `focusLog[]` array, oldest-first `goals[]` array) and the `updateMuhasaba` / `updateFocusLog` / `updateGoals` interfaces are unchanged; see the data-shape section. **No inline field is an unbounded growth candidate anymore.** The main user doc now holds only `prayerLog`, `settings`, `qaza`, `savedVerses`, `notifications` (all bounded).
- **AI report cache**: stored at `muhasaba[day].aiReport` so re-renders never re-bill Gemini. Manual regenerate is the only same-day re-call.
