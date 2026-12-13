// Focus-timer hook. Owns every piece of state and side-effect for the
// pomodoro dial:
//   - dial state (running/paused, current seconds, target minutes, durations)
//   - which task is linked (goalId + taskId)
//   - the 1-second tick interval
//   - end-of-session bookkeeping (focusLog entry, task counters, chime)
//   - early-end + reset semantics
//   - pom-duration persistence + restoration from settings
//
// The hook is deliberately UI-agnostic. The consumer passes an optional
// onSessionStart callback for things like "switch to the focus tab" when
// a session starts — that lives outside the timer's concern.
//
// ── Wall-clock timing ──────────────────────────────────────────────────
// Time is tracked from the system clock, NOT by decrementing a counter
// in setInterval. Browsers throttle background-tab intervals (mobile
// Safari freezes them entirely when the screen locks), so the old
// "subtract 1 per tick" approach silently undercounted long sessions
// and credited the *target* minutes to focusLog regardless of actual
// elapsed time. With wall-clock math:
//   - startedAtRef     timestamp of the current run (null when paused)
//   - accumulatedSecRef seconds already banked from prior runs of THIS session
//   - targetSecRef     total target seconds for the session
//   - elapsed = accumulated + (running ? Date.now() - startedAt : 0)
// The tick interval is now purely a re-render trigger; the math is what
// matters. visibilitychange also forces an immediate sync so a session
// that completed while backgrounded fires its completion the moment the
// user returns.

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_DURATIONS } from "../lib/constants";
import { newId } from "../lib/ids";
import { localDateStr } from "../lib/dates";
import { getFocusSeconds, FOCUS_SESSION_KEY, readFocusSession } from "../lib/focus";
import { isRecurring } from "../lib/goals";
import { taskLoggedMins } from "../lib/goalStats";
import { getAudioCtx, playTimerSound } from "../lib/audio";
import { haptic } from "../lib/feedback";

export function useFocusTimer({
  goals,
  // focusLog is the source of truth for a task's logged minutes (tasks no
  // longer store totalTime/sessions), used to compute the draining ETA budget.
  focusLog,
  applyFocusLogUpdate,
  settingsFromDb,
  userSettings,
  updateSettings,
  onSessionStart,
  // Called when the user starts a task whose logged time already meets/exceeds
  // its ETA (the budget is spent) — lets the host nudge "mark complete" instead
  // of opening another full block. Kept in a ref below so it doesn't churn
  // startTaskTimer's identity every render.
  onBudgetSpent,
}) {
  // An in-flight session saved by a previous page load (reload, deploy
  // auto-reload, OS killing the PWA). Read once; it seeds the state below.
  const [restored] = useState(readFocusSession);
  const [pomDurations, setPomDurations] = useState(DEFAULT_DURATIONS);
  const [pomSeconds, setPomSeconds] = useState(() => {
    if (!restored) return getFocusSeconds(null, DEFAULT_DURATIONS);
    const live = restored.startedAt ? (Date.now() - restored.startedAt) / 1000 : 0;
    return Math.max(0, Math.ceil(restored.targetSec - restored.accumulatedSec - live));
  });
  const [pomRunning, setPomRunningInternal] = useState(() => !!restored?.running);
  const [pomTaskId, setPomTaskId] = useState(() => restored?.taskId ?? null);
  const [pomGoalId, setPomGoalId] = useState(() => restored?.goalId ?? null);
  const [pomFocusTargetMins, setPomFocusTargetMins] = useState(() => restored?.targetMins ?? DEFAULT_DURATIONS.defaultFocus);
  // The most-recent finished session, used to render the celebration banner
  // on the Focus tab. Clears when a new session starts or the user dismisses.
  // Shape: { id, taskId, goalId, mins, completedAt, kind: "complete" | "early" }
  // `id` matches the focusLog entry so the consumer can patch its `note`
  // field from the post-session "What moved forward?" prompt.
  const [lastSession, setLastSession] = useState(null);
  const intervalRef = useRef(null);
  const runningRef = useRef(!!restored?.running);
  const startedAtRef = useRef(restored?.startedAt ?? null);
  const accumulatedSecRef = useRef(restored?.accumulatedSec ?? 0);
  const onBudgetSpentRef = useRef(onBudgetSpent);
  useEffect(() => { onBudgetSpentRef.current = onBudgetSpent; });
  const targetSecRef = useRef(restored?.targetSec ?? getFocusSeconds(null, DEFAULT_DURATIONS));
  const settingsAppliedRef = useRef(false);

  // Restore pom durations + dial defaults from settings on first load.
  useEffect(() => {
    if (settingsAppliedRef.current || !settingsFromDb?.pomDurations) return;
    settingsAppliedRef.current = true;
    setPomDurations(settingsFromDb.pomDurations);
    // A session already in progress (restored, or started before settings
    // arrived) owns the dial — don't snap it back to the default length.
    if (runningRef.current || accumulatedSecRef.current > 0) return;
    const startSecs = getFocusSeconds(null, settingsFromDb.pomDurations);
    setPomSeconds(startSecs);
    targetSecRef.current = startSecs;
    setPomFocusTargetMins(settingsFromDb.pomDurations.defaultFocus || DEFAULT_DURATIONS.defaultFocus);
  }, [settingsFromDb]);

  // Current elapsed seconds for the active session, summed across runs.
  // Safe to call when paused (returns just the banked accumulation) or
  // idle (returns 0). Reads from refs so it doesn't pin a stale value.
  function currentElapsedSec() {
    const fromActive = startedAtRef.current != null ? (Date.now() - startedAtRef.current) / 1000 : 0;
    return accumulatedSecRef.current + fromActive;
  }

  // Setter wrapper so refs stay in sync with the running flag. Every
  // running→paused transition banks the active run into accumulated; every
  // paused→running transition snapshots the resume timestamp. Without
  // this, a pause would lose all elapsed time and a resume would treat
  // every session as fresh. The refs are updated synchronously here, not
  // inside a state updater (StrictMode double-invokes updaters in dev, which
  // would bank a run twice). Returned as `setPomRunning`.
  const setPomRunning = useCallback((next) => {
    if (next === runningRef.current) return;
    runningRef.current = next;
    if (next) {
      startedAtRef.current = Date.now();
    } else if (startedAtRef.current != null) {
      accumulatedSecRef.current += (Date.now() - startedAtRef.current) / 1000;
      startedAtRef.current = null;
    }
    setPomRunningInternal(next);
  }, []);

  // Mirror the in-flight session to localStorage so a reload resumes it. Runs
  // after every start / pause / resume / task switch; the explicit clears in
  // complete / end-early / reset cover the transitions that don't change
  // these deps (e.g. resetting an already-paused dial).
  useEffect(() => {
    try {
      if (!runningRef.current && accumulatedSecRef.current <= 0) {
        localStorage.removeItem(FOCUS_SESSION_KEY);
        return;
      }
      localStorage.setItem(FOCUS_SESSION_KEY, JSON.stringify({
        taskId: pomTaskId,
        goalId: pomGoalId,
        targetMins: pomFocusTargetMins,
        targetSec: targetSecRef.current,
        accumulatedSec: accumulatedSecRef.current,
        startedAt: startedAtRef.current,
        running: runningRef.current,
        savedAt: Date.now(),
      }));
    } catch { /* storage unavailable — the session just won't survive a reload */ }
  }, [pomRunning, pomTaskId, pomGoalId, pomFocusTargetMins]);

  const clearSavedSession = () => {
    try { localStorage.removeItem(FOCUS_SESSION_KEY); } catch { /* ignore */ }
  };

  // Append a focusLog entry for `mins` on a task, stamped at `at`.
  const logFocus = useCallback((mins, taskId, goalId, at) => {
    const entry = {
      id: newId(),
      taskId,
      goalId,
      mins,
      at: at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      day: localDateStr(at),
      // Sort key for the sharded focusLog subcollection — the entry docs come
      // back unordered, so this reconstructs newest-first on load. Displayed
      // time still comes from `at`/`day`.
      createdAt: at.getTime(),
    };
    applyFocusLogUpdate((l) => [entry, ...l]);
    return entry;
  }, [applyFocusLogUpdate]);

  const stopTimer = useCallback(() => {
    clearInterval(intervalRef.current);
    setPomRunning(false);
  }, [setPomRunning]);

  // Session-complete bookkeeping. Pulled into its own callback because
  // both the tick AND the visibility-resync path can trigger completion
  // — if the user backgrounded a 25-min session and returns 30 min
  // later, completion fires on visibility, not on a tick that never ran.
  const completeSession = useCallback(() => {
    const target = targetSecRef.current;
    if (target <= 0) return;
    // Credit at most the target — backgrounded sessions can run past
    // target by minutes, but the user reserved exactly `target` for this
    // task. Don't inflate focusLog totals.
    const mins = Math.max(1, Math.round(target / 60));
    // Stamp the moment the target was actually reached, not "now": a session
    // that ended while the phone was locked is only noticed on return, and a
    // 23:45 start would otherwise be credited to the next day.
    const overshootSec = Math.max(0, currentElapsedSec() - target);
    const at = new Date(Date.now() - overshootSec * 1000);
    // The focusLog entry IS the record of this session — task minute/session
    // totals are derived from focusLog, so nothing is written back onto the goal.
    const entry = logFocus(mins, pomTaskId, pomGoalId, at);
    setLastSession({ id: entry.id, taskId: pomTaskId, goalId: pomGoalId, mins, completedAt: at.toISOString(), kind: "complete" });
    playTimerSound("focusEnd");
    haptic([0, 30, 40, 30]);   // celebratory buzz on mobile, matching the reward system
    accumulatedSecRef.current = 0;
    startedAtRef.current = null;
    runningRef.current = false;
    clearSavedSession();
    const task = pomGoalId && pomTaskId
      ? goals.find((g) => g.id === pomGoalId)?.tasks.find((t) => t.id === pomTaskId)
      : null;
    const nextMins = task?.eta || pomDurations.defaultFocus;
    setPomFocusTargetMins(nextMins);
    const nextSecs = getFocusSeconds(nextMins, pomDurations);
    targetSecRef.current = nextSecs;
    setPomSeconds(nextSecs);
    setPomRunningInternal(false);
  }, [pomGoalId, pomTaskId, goals, pomDurations, logFocus]);

  // Sync the displayed pomSeconds from wall-clock. If we've crossed the
  // target, complete. Cheap; safe to call from the tick AND from a
  // visibility-change event.
  const syncFromClock = useCallback(() => {
    const target = targetSecRef.current;
    const elapsed = currentElapsedSec();
    const remainingSec = target - elapsed;
    if (remainingSec <= 0) {
      completeSession();
      return;
    }
    setPomSeconds(Math.ceil(remainingSec));
  }, [completeSession]);

  // Tick — fires every 1s while running. The math lives in syncFromClock;
  // the interval just keeps the display fresh while the tab is foreground.
  // When backgrounded, the interval may pause; visibility-change handler
  // below catches up on return.
  useEffect(() => {
    if (!pomRunning) {
      clearInterval(intervalRef.current);
      return;
    }
    syncFromClock();
    intervalRef.current = setInterval(syncFromClock, 1000);
    return () => clearInterval(intervalRef.current);
  }, [pomRunning, syncFromClock]);

  // Re-sync the instant the tab becomes visible again — for the case
  // where the timer should have ended while backgrounded.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && pomRunning) syncFromClock();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [pomRunning, syncFromClock]);

  // Link a task and start. If the same task is already running, this acts
  // as a toggle (stop). Pre-warms the AudioContext under the click so the
  // end-of-session chime can fire even if the tab loses focus later.
  const startTaskTimer = useCallback((goalId, taskId, opts = {}) => {
    if (pomRunning && pomTaskId === taskId) { stopTimer(); return; }
    // Same task, paused mid-session → resume rather than restart (a restart
    // would throw the banked minutes away).
    if (!pomRunning && pomTaskId === taskId && accumulatedSecRef.current > 0) {
      getAudioCtx();
      setPomRunning(true);
      if (onSessionStart) onSessionStart();
      return;
    }
    const task = goals.find((g) => g.id === goalId)?.tasks.find((t) => t.id === taskId);
    // The ETA is a budget that drains across laps: start the dial at the
    // remaining minutes (eta − time already logged), not the full estimate.
    // For a RECURRING habit the budget is per-DAY — lifetime minutes would
    // drain it permanently after a few days and turn every start into the
    // "estimate reached" nudge. One-shot tasks budget against lifetime minutes.
    // Once the budget is spent, defer to the host's "mark complete" nudge
    // instead of opening another full block (unless forced).
    const eta = task?.eta;
    const recurring = isRecurring(task);
    const logged = task ? taskLoggedMins(focusLog, taskId, { todayOnly: recurring }) : 0;
    const remaining = eta ? eta - logged : null;
    if (eta && remaining <= 0 && !opts.force && onBudgetSpentRef.current) {
      onBudgetSpentRef.current(goalId, taskId);
      return;
    }
    const focusMins = (remaining != null && remaining > 0) ? remaining : pomDurations.defaultFocus;
    getAudioCtx();
    // Switching away from a session in progress: credit the time already spent
    // to the task it was spent on. Under 30s reads as an accidental start.
    const bankedSec = currentElapsedSec();
    stopTimer();
    if (bankedSec >= 30) logFocus(Math.max(1, Math.round(bankedSec / 60)), pomTaskId, pomGoalId, new Date());
    setPomGoalId(goalId);
    setPomTaskId(taskId);
    setPomFocusTargetMins(focusMins);
    const startSecs = getFocusSeconds(focusMins, pomDurations);
    setPomSeconds(startSecs);
    targetSecRef.current = startSecs;
    accumulatedSecRef.current = 0;
    startedAtRef.current = null;     // setPomRunning below will set it
    setLastSession(null); // a new session begins — close the previous celebration
    setPomRunning(true);
    if (onSessionStart) onSessionStart();
  }, [pomRunning, pomTaskId, pomGoalId, goals, focusLog, pomDurations, stopTimer, setPomRunning, onSessionStart, logFocus]);

  const dismissLastSession = useCallback(() => setLastSession(null), []);

  // Patch the `note` field on the most-recently-completed session's
  // focusLog entry. Used by the "What moved forward?" prompt on the
  // celebration banner. Empty strings are stored as undefined so the
  // entry stays clean when the user backspaces everything out.
  const updateLastSessionNote = useCallback((text) => {
    if (!lastSession?.id) return;
    const trimmed = (text || "").trim();
    applyFocusLogUpdate((log) =>
      log.map((l) => l.id !== lastSession.id ? l : (trimmed ? { ...l, note: trimmed } : (() => {
        const { note: _drop, ...rest } = l;
        return rest;
      })())),
    );
  }, [lastSession, applyFocusLogUpdate]);

  // Dual behaviour:
  //  - If a task is linked, delink it but preserve remaining minutes as a
  //    fresh general focus block — abort the task without losing the
  //    time you'd set aside.
  //  - No task linked: just reset to default focus length.
  const resetTimer = useCallback(() => {
    stopTimer();
    clearSavedSession();
    if (pomTaskId) {
      const remainingMins = Math.max(1, Math.ceil((targetSecRef.current - currentElapsedSec()) / 60));
      setPomGoalId(null);
      setPomTaskId(null);
      setPomFocusTargetMins(remainingMins);
      const newTarget = remainingMins * 60;
      targetSecRef.current = newTarget;
      setPomSeconds(newTarget);
      accumulatedSecRef.current = 0;
      startedAtRef.current = null;
      return;
    }
    const startSecs = getFocusSeconds(pomFocusTargetMins, pomDurations);
    setPomSeconds(startSecs);
    targetSecRef.current = startSecs;
    accumulatedSecRef.current = 0;
    startedAtRef.current = null;
  }, [pomTaskId, pomFocusTargetMins, pomDurations, stopTimer]);

  const endFocusEarly = useCallback(() => {
    // Allow ending from either running OR paused state — both have real
    // elapsed time worth crediting. Bail only when nothing has actually
    // elapsed yet (idle dial / fresh reset). Read elapsed LIVE via
    // currentElapsedSec() (which sums accumulated + the active run from
    // startedAtRef) *before* stopTimer(): stopTimer banks the active run
    // through a setState updater that React defers past this synchronous
    // code, so reading accumulatedSecRef afterwards would miss the whole
    // running delta and under-credit (often to 0) a never-paused session.
    const elapsedSec = currentElapsedSec();
    stopTimer();
    if (elapsedSec <= 0) return;
    const mins = Math.max(1, Math.round(elapsedSec / 60));
    const at = new Date();
    // No task write-back — task totals derive from focusLog (see completeSession).
    const entry = logFocus(mins, pomTaskId, pomGoalId, at);
    setLastSession({ id: entry.id, taskId: pomTaskId, goalId: pomGoalId, mins, completedAt: at.toISOString(), kind: "early" });
    accumulatedSecRef.current = 0;
    startedAtRef.current = null;
    clearSavedSession();
    const task = pomGoalId && pomTaskId
      ? goals.find((g) => g.id === pomGoalId)?.tasks.find((t) => t.id === pomTaskId)
      : null;
    // Reset the idle dial to the budget REMAINING after crediting this lap, so
    // the next Start (and the resting display) reflect the drained ETA rather
    // than snapping back to the full estimate. Falls back to the full eta /
    // default when there's no remaining budget (the mark-complete nudge handles
    // the fully-spent case on the next Start). `focusLog` here predates this
    // lap's entry (state updates async), so add `mins` back in. Habits budget
    // per-day, matching startTaskTimer.
    const recurring = isRecurring(task);
    const loggedAfter = (task ? taskLoggedMins(focusLog, pomTaskId, { todayOnly: recurring }) : 0) + mins;
    const remainingAfter = task?.eta ? task.eta - loggedAfter : null;
    const focusMins = (remainingAfter != null && remainingAfter > 0) ? remainingAfter : (task?.eta || pomDurations.defaultFocus);
    setPomFocusTargetMins(focusMins);
    const nextSecs = getFocusSeconds(focusMins, pomDurations);
    targetSecRef.current = nextSecs;
    setPomSeconds(nextSecs);
  }, [pomTaskId, pomGoalId, goals, focusLog, pomDurations, stopTimer, logFocus]);

  // Update a duration field (defaultFocus / break) and persist. When the
  // user is sitting idle with no task linked, reflect the new defaultFocus
  // on the dial immediately. With a task linked, the task's eta owns the
  // dial — don't override.
  const updatePomDuration = useCallback((field, value) => {
    const nextVal = Math.max(1, Number(value) || 1);
    const nextDurations = { ...pomDurations, [field]: nextVal };
    setPomDurations(nextDurations);
    updateSettings((prev) => ({ ...prev, pomDurations: nextDurations }));
    if (!pomRunning && !pomTaskId && field === "defaultFocus") {
      setPomFocusTargetMins(nextVal);
      const nextSecs = getFocusSeconds(nextVal, nextDurations);
      setPomSeconds(nextSecs);
      targetSecRef.current = nextSecs;
      accumulatedSecRef.current = 0;
      startedAtRef.current = null;
    }
  }, [pomDurations, pomRunning, pomTaskId, updateSettings]);

  const activeTask = pomGoalId && pomTaskId
    ? goals.find((g) => g.id === pomGoalId)?.tasks.find((t) => t.id === pomTaskId)
    : null;

  return {
    pomSeconds,
    pomRunning,
    pomTaskId,
    pomGoalId,
    pomFocusTargetMins,
    pomDurations,
    activeTask,
    lastSession,
    setPomRunning,
    startTaskTimer,
    stopTimer,
    resetTimer,
    endFocusEarly,
    updatePomDuration,
    dismissLastSession,
    updateLastSessionNote,
  };
}
