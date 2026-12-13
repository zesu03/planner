// Quran reading tracker — pure helpers, no React.
//
// Storage (see CLAUDE.md "Quran tracker"):
//   • pages read on a day → `muhasaba[day].quranRead` (a number). It lives on
//     the day's muhasaba doc, so the Muhasaba day picker corrects past days.
//     (`muhasaba[day].quranPages` is the older free-text field; it's kept as
//     the optional "what did I read" note.)
//   • the user's target → `settings.quranGoal`, one of two modes:
//       khatm — read `totalPages`, starting from `startPage`, optionally by a
//               `deadline`; the daily quota is derived from what's left.
//       daily — a plain `perDay` page count, no end.
//     `startDate` is the first day whose pages count toward the target.
import { addDaysToStr } from "./dates";

export const MUSHAF_PAGES = 604; // Madani mushaf
export const MAX_MUSHAF_PAGES = 2000;
export const DAILY_PRESETS = [1, 2, 5, 10, 20]; // 20 pages ≈ one juz

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function clampInt(v, min, max, fallback) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Whole days from `a` to `b` (both "YYYY-MM-DD"); negative if b is earlier.
export function daysBetween(a, b) {
  const t = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / 86400000);
}

// Pages read on `day` (0 when unset or junk).
export function quranReadOn(muhasaba, day) {
  return clampInt(muhasaba?.[day]?.quranRead, 0, MAX_MUSHAF_PAGES, 0);
}

// The stored target, normalised — or null when none is set (or it's junk).
export function normalizeQuranGoal(g) {
  if (!g || typeof g !== "object" || !YMD.test(g.startDate || "")) return null;
  const mode = g.mode === "daily" ? "daily" : "khatm";
  const totalPages = clampInt(g.totalPages, 1, MAX_MUSHAF_PAGES, MUSHAF_PAGES);
  return {
    mode,
    totalPages,
    startPage: clampInt(g.startPage, 1, totalPages, 1),
    startDate: g.startDate,
    deadline: mode === "khatm" && YMD.test(g.deadline || "") ? g.deadline : null,
    perDay: clampInt(g.perDay, 1, MAX_MUSHAF_PAGES, 5),
  };
}

// Apply an edited target. `startDate` moves to `today` only when WHERE you are
// changes (mode, total or start page) — pages logged before that no longer
// describe the new position. Changing just the deadline or daily amount keeps
// the history counting. Every key is written (null, not absent) because
// settings save as a merge delta that can't express a removed key.
export function nextQuranGoal(prev, draft, today) {
  const p = normalizeQuranGoal(prev);
  const merged = normalizeQuranGoal({ ...(p || {}), ...draft, startDate: p?.startDate || today });
  const moved = !p || merged.mode !== p.mode || merged.totalPages !== p.totalPages || merged.startPage !== p.startPage;
  return { ...merged, startDate: moved ? today : p.startDate };
}

// A fresh khatm from page 1 after finishing one. If pages were already logged
// today they finished the old khatm, so the new one starts counting tomorrow.
export function freshKhatm(goal, muhasaba, today) {
  const g = normalizeQuranGoal(goal);
  return {
    mode: "khatm",
    totalPages: g?.totalPages || MUSHAF_PAGES,
    startPage: 1,
    startDate: quranReadOn(muhasaba, today) > 0 ? addDaysToStr(today, 1) : today,
    deadline: null,
    perDay: g?.perDay || 5,
  };
}

// Everything the tracker shows, as of `today`.
export function quranProgress(goalIn, muhasaba, today) {
  const goal = normalizeQuranGoal(goalIn);
  const todayRead = quranReadOn(muhasaba, today);
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const day = addDaysToStr(today, i - 6);
    return { day, pages: quranReadOn(muhasaba, day) };
  });
  const base = { goal, todayRead, last7 };
  // Average over the last 7 days — or fewer, if the target is younger than
  // that, so a new target isn't dragged down by days before it existed.
  const span = goal ? Math.min(7, Math.max(1, daysBetween(goal.startDate, today) + 1)) : 7;
  const avg = last7.slice(7 - span).reduce((s, x) => s + x.pages, 0) / span;
  if (!goal) return { ...base, avg, dailyTarget: null };

  const inWindow = (d) => d >= goal.startDate && d <= today;
  const read = Object.keys(muhasaba || {}).filter(inWindow).reduce((s, d) => s + quranReadOn(muhasaba, d), 0);
  const todayCounted = inWindow(today) ? todayRead : 0;

  if (goal.mode === "daily") {
    return { ...base, avg, read, dailyTarget: goal.perDay, metToday: todayRead >= goal.perDay };
  }

  const before = goal.startPage - 1; // pages already behind you when the target began
  const position = Math.min(goal.totalPages, before + read);
  const remaining = goal.totalPages - position;
  const complete = remaining <= 0;
  const daysLeft = goal.deadline ? daysBetween(today, goal.deadline) + 1 : null; // today included
  // Today's quota is fixed for the whole day: what was left this morning,
  // spread over the days left. Logging pages fills it; it doesn't shrink it.
  const leftThisMorning = goal.totalPages - Math.min(goal.totalPages, before + read - todayCounted);
  const dailyTarget = complete ? 0 : daysLeft != null && daysLeft > 0 ? Math.ceil(leftThisMorning / daysLeft) : null;
  const finishEta = !complete && avg > 0 ? addDaysToStr(today, Math.ceil(remaining / avg)) : null;
  return {
    ...base,
    avg,
    read,
    position,
    remaining,
    pct: Math.round((position / goal.totalPages) * 100),
    complete,
    daysLeft,
    overdue: !complete && daysLeft != null && daysLeft <= 0,
    dailyTarget,
    metToday: dailyTarget != null && todayRead >= dailyTarget,
    finishEta,
    onTrack: complete || (!!goal.deadline && !!finishEta && finishEta <= goal.deadline),
  };
}

// One short line for the Muhasaba Quran box ("212/604 · 14/day").
export function quranSummary(progress) {
  const { goal } = progress;
  if (!goal) return "Set a target";
  if (goal.mode === "daily") return `${progress.todayRead}/${goal.perDay} today`;
  if (progress.complete) return "Khatm complete ✓";
  const pos = `${progress.position}/${goal.totalPages}`;
  if (progress.overdue) return `${pos} · past deadline`;
  if (progress.dailyTarget != null) return `${pos} · ${progress.dailyTarget}/day`;
  return `${pos} pages`;
}
