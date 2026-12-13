// NowCard — the Dashboard hero. A single, time-aware focal card that answers
// "what do I do right now?" so the home screen has one place for the eye to
// land instead of a wall of equal-weight cards.
//
// Composition (matches the Sand & Jade mockup):
//   • The next/ due prayer is the serif HEADLINE — this is a prayer-first app.
//   • A circular focus ring (today's minutes vs the daily goal), top-right.
//   • A labelled five-prayer dot row as glanceable daily progress.
//   • ONE primary action, chosen by phase + state, and the istiqāmah streak.
//
// Presentational: all data + callbacks come from the Dashboard as props.

import { useEffect, useState } from "react";
import { PRAYER_COLORS } from "../lib/constants";
import { PrayerIcon, Icon } from "./icons";
import { localDateStr } from "../lib/dates";
import { prayerDisplayName, prayerWindowRemaining, fmtMinsLeft, WINDOW_ENDING_SOON_MINS } from "../lib/prayer";
import { fmtTime } from "../lib/focus";
import { rewardPrayerMark } from "../lib/feedback";
import { fastPhase } from "../lib/ramadan";
import { goldA, ink, tintA } from "../lib/styles";

const OBLIGATORY = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];

const PHASE = {
  morning: { eyebrow: "Morning", title: "Begin with intention", glow: "rgba(224,192,106,0.18)" },   // warm gold dawn
  midday:  { eyebrow: "Midday",  title: "Carry the niyyah forward", glow: "rgba(124,195,157,0.15)" }, // jade
  evening: { eyebrow: "Evening", title: "Close the day in account", glow: "rgba(90,120,95,0.20)" },   // dusky green
};

function parseHHMM(s) {
  if (typeof s !== "string") return null;
  const m = s.match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function fmtCountdown(mins) {
  if (mins == null) return "";
  if (mins <= 0) return "now";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `in ${m} min`;
  if (m === 0) return `in ${h}h`;
  return `in ${h}h ${m}m`;
}

export default function NowCard({
  dayPhase = "midday",
  prayerTimesSet,
  prayerTimes,
  nextPrayer,
  // Window gate + effective-day done check from usePrayerLog. `prayerDoneToday`
  // resolves Isha to YESTERDAY between midnight and Fajr — the same day a tap
  // writes to — so the dot reflects what the tap just did.
  canMarkPrayer,
  prayerDoneToday,
  prayerCity,
  prayersTodaySummary,
  focusTodaySummary,
  firstTask,
  muhasabaStateValue,
  streak = 0,
  todayActive = false,
  // Live focus-session state — when a session is running the hero must not
  // offer "Start" (which would stop/abandon it); it offers "Resume" instead.
  pomRunning = false,
  pomSeconds = 0,
  runningTaskText = null,
  onOpenPrayer,
  onOpenAddPrayer,
  onStartTask,
  onTogglePrayer,
  onOpenFocus,
  onOpenMuhasaba,
  onOpenGoals,
  // Ramadan mode (lib/ramadan ramadanStatus for today, or null). Adds NO
  // height: the location line becomes the fasting line, and on fasting days
  // the dot row gains a sixth "Fast" dot.
  ramadan = null,
  fastDone = false,
  onToggleFast,
}) {
  // Live clock — refresh the countdown + displayed time every 30s.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  const phase = PHASE[dayPhase] || PHASE.midday;

  const doneSet = new Set(prayersTodaySummary?.done || []);
  const isDone = (p) => (prayerDoneToday ? prayerDoneToday(p) : doneSet.has(p));
  const nextName = nextPrayer && !nextPrayer.tomorrow ? nextPrayer.name : null;

  // Mark/unmark straight from the hero (no detour to the Prayer tab), with the
  // same quiet chime + haptic the Prayer tab gives a NEW mark.
  const markPrayer = (p) => {
    if (!onTogglePrayer) return;
    const wasDone = isDone(p);
    onTogglePrayer(p);
    if (!wasDone) rewardPrayerMark();
  };

  // How long the due prayer stays on time — "ends in 42 min", warning-tinted
  // once it's nearly gone.
  const windowLeft = nextPrayer?.due ? prayerWindowRemaining(prayerTimes, nextPrayer.name, now) : null;
  const windowEnding = windowLeft != null && windowLeft <= WINDOW_ENDING_SOON_MINS;

  const focusMins = focusTodaySummary?.mins || 0;
  const focusGoal = focusTodaySummary?.goal || 60;
  const focusPct = Math.min(100, Math.round((focusMins / Math.max(1, focusGoal)) * 100));

  // Countdown to next prayer (wraps past midnight for tomorrow's first).
  let countdown = null;
  if (nextPrayer && !nextPrayer.due) {
    const t = parseHHMM(nextPrayer.time);
    if (t != null) {
      let diff = t - (now.getHours() * 60 + now.getMinutes());
      // Only tomorrow's first prayer wraps past midnight. A today prayer
      // whose minute just passed stays <=0 so fmtCountdown reads "now".
      if (diff < 0 && nextPrayer.tomorrow) diff += 1440;
      countdown = diff;
    }
  }

  // ── One clear primary action, chosen by phase + state ──
  const cta = (() => {
    // A running session takes priority over everything: the label must say
    // "Resume" and route to Focus, NEVER re-invoke onStartTask (which stops the
    // same task or abandons a different one — see useFocusTimer.startTaskTimer).
    if (pomRunning) {
      return {
        label: runningTaskText
          ? `Resume: ${runningTaskText} · ${fmtTime(pomSeconds)} left`
          : `Resume focus · ${fmtTime(pomSeconds)} left`,
        onClick: onOpenFocus,
      };
    }
    // A prayer whose window is open and unlogged outranks tasks and muhasaba —
    // this is a prayer-first app. Marks it in place.
    if (prayerTimesSet && nextPrayer?.due) {
      return {
        label: `Mark ${prayerDisplayName(nextPrayer.name, localDateStr())} prayed`,
        onClick: () => markPrayer(nextPrayer.name),
      };
    }
    if (dayPhase === "evening" && muhasabaStateValue !== "filled") {
      return {
        label: muhasabaStateValue === "partial" ? "Continue tonight's muhasaba" : "Begin tonight's muhasaba",
        onClick: onOpenMuhasaba,
      };
    }
    if (firstTask) {
      return { label: `Start: ${firstTask.task.text}`, onClick: () => onStartTask?.(firstTask.goal.id, firstTask.task.id) };
    }
    if (!prayerTimesSet) return { label: "Set your prayer times", onClick: onOpenAddPrayer };
    if (muhasabaStateValue !== "filled") return { label: "Open tonight's muhasaba", onClick: onOpenMuhasaba };
    return { label: "Start a focus block", onClick: onOpenFocus };
  })();

  // Prayer headline (the serif focal line) + its eyebrow.
  let prayerEyebrow, prayerLabel, prayerColor = "var(--gold)", urgent = false;
  if (!prayerTimesSet) {
    prayerEyebrow = "Prayer times"; prayerLabel = "Not set yet";
  } else if (nextPrayer?.due) {
    prayerEyebrow = "Due now · not prayed";
    prayerLabel = prayerDisplayName(nextPrayer.name, localDateStr());
    prayerColor = PRAYER_COLORS[nextPrayer.name] || "var(--gold)";
    urgent = true;
  } else if (nextPrayer) {
    prayerEyebrow = nextPrayer.tomorrow ? "Tomorrow's first prayer" : "Next prayer";
    prayerLabel = `${prayerDisplayName(nextPrayer.name, localDateStr())} · ${fmtCountdown(countdown)}`;
    prayerColor = PRAYER_COLORS[nextPrayer.name] || "var(--gold)";
  }
  // Ramadan line — replaces the location line for the month (plus the eve and
  // Eid), so the card stays the same height.
  const ramadanLine = (() => {
    if (!ramadan) return null;
    if (ramadan.kind === "eve") return { icon: "night", text: "Ramadan begins tomorrow · first tarawih tonight" };
    if (ramadan.kind === "eid") return { icon: "sparkles", text: "Eid Mubarak" };
    const head = `Ramadan ${ramadan.day}`;
    const f = fastPhase(prayerTimes, now);
    if (!f) return { icon: "night", text: head };
    // Suhoor ends at Fajr and iftar is at Maghrib — when the headline is
    // already counting down to that prayer, don't repeat the countdown.
    const echoes = (p) => nextPrayer?.name === p && !nextPrayer.due && !nextPrayer.tomorrow;
    const cd = (p) => (echoes(p) ? "" : ` · ${fmtCountdown(f.mins)}`);
    if (f.phase === "suhoor") return { icon: "suhoor", text: `${head} · suhoor ends ${f.time}${cd("Fajr")}` };
    if (f.phase === "fasting") return { icon: "iftar", text: `${head} · iftar ${f.time}${cd("Maghrib")}` };
    return { icon: "suhoor", text: `${head} · suhoor tomorrow ends around ${f.time}` };
  })();
  const showFastDot = ramadan?.kind === "ramadan" && !!onToggleFast;
  const toggleFast = () => {
    if (!onToggleFast) return;
    onToggleFast();
    if (!fastDone) rewardPrayerMark();
  };

  const prayerIconName = prayerTimesSet && nextPrayer ? nextPrayer.name : null;
  const RC = 2 * Math.PI * 32; // focus-ring circumference

  const openPrayer = prayerTimesSet ? onOpenPrayer : onOpenAddPrayer;

  return (
    <div style={{
      position: "relative",
      overflow: "hidden",
      borderRadius: "var(--border-radius-lg)",
      border: `0.5px solid ${goldA(38)}`,
      background: `radial-gradient(120% 120% at 100% 0%, ${phase.glow} 0%, transparent 55%), var(--bg-card)`,
      padding: "22px 24px 18px",
      marginBottom: 18,
      boxShadow: "var(--shadow-card)",
    }}>
      {/* Split hero — prayer status (left) | focus ring + one action + streak
          (right). Grid on desktop with a divider; stacks on mobile. */}
      <div className="nowcard-hero">
        {/* LEFT — prayer headline (tap → Prayer) + tap-to-log dot row */}
        <div className="nowcard-hero-l">
          <div
            onClick={openPrayer}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPrayer?.(); } }}
            style={{ cursor: "pointer", minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.7px", textTransform: "uppercase", color: urgent ? ink(prayerColor) : "var(--gold)", marginBottom: 6, display: "flex", alignItems: "center", gap: 7 }}>
              {prayerIconName && <span style={{ display: "flex", color: ink(prayerColor) }}><PrayerIcon name={prayerIconName} size={15} /></span>}
              {prayerEyebrow || phase.eyebrow}
            </div>
            <div className="serif" style={{ fontSize: 27, fontWeight: 600, color: "var(--text-primary)", lineHeight: 1.12, letterSpacing: "-0.3px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {prayerLabel || phase.title}
            </div>
            {windowLeft != null && (
              <div style={{ fontSize: 13, marginTop: 6, fontWeight: windowEnding ? 600 : 400, color: windowEnding ? "var(--color-text-warning)" : "var(--text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
                <Icon name="clock" size={14} /> {windowEnding ? "Ending soon · " : ""}window ends in {fmtMinsLeft(windowLeft)}
              </div>
            )}
            {ramadanLine ? (
              <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ display: "inline-flex", color: "var(--noor-ink)", flexShrink: 0 }}><Icon name={ramadanLine.icon} size={14} /></span>
                <span>{ramadanLine.text}</span>
              </div>
            ) : prayerCity && prayerTimesSet && (
              <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
                <Icon name="location" size={14} /> {prayerCity}
              </div>
            )}
          </div>

          {/* Labelled five-prayer dot row — tap a prayer to log/unlog it for its
              effective day (onTogglePrayer routes through the same window guard as
              the Prayer tab, so tapping one whose time hasn't come is a safe no-op). */}
          {prayerTimesSet && (
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 18, maxWidth: 420 }}>
              {OBLIGATORY.map((p) => {
                const done = isDone(p);
                const isNext = p === nextName;
                // A prayer whose time hasn't come can't be logged — dim it and
                // say so, rather than a tap that silently does nothing.
                const upcoming = !done && canMarkPrayer ? !canMarkPrayer(p) : false;
                const tappable = !!onTogglePrayer && !upcoming;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={tappable ? () => markPrayer(p) : undefined}
                    disabled={!tappable}
                    aria-pressed={done}
                    aria-label={`${p}${done ? " — prayed, tap to unlog" : upcoming ? " — not started yet" : " — tap to log as prayed"}`}
                    title={`${p}${done ? " · prayed" : upcoming ? ` · starts ${prayerTimes?.[p] || "later"}` : ""}`}
                    style={{
                      display: "flex", flexDirection: "column", alignItems: "center", gap: 8,
                      flex: 1, minWidth: 0, minHeight: 44, padding: "6px 2px",
                      background: "none", border: "none", borderRadius: "var(--border-radius-md)",
                      cursor: tappable ? "pointer" : "default",
                      opacity: upcoming ? 0.45 : 1,
                      transition: "background 0.15s ease",
                    }}
                    onMouseEnter={(e) => { if (tappable) e.currentTarget.style.background = "var(--color-background-secondary)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "none"; }}>
                    <span style={{
                      width: 12, height: 12, borderRadius: "50%",
                      background: done ? (PRAYER_COLORS[p] || "var(--gold)") : "transparent",
                      border: `2px solid ${done ? "transparent" : isNext ? goldA(70) : "var(--color-border-secondary)"}`,
                      boxShadow: isNext && !done ? `0 0 0 4px ${goldA(15)}` : "none",
                    }} />
                    <span style={{ fontSize: 11.5, color: done ? "var(--text-secondary)" : "var(--text-muted)", fontWeight: done ? 600 : 400, letterSpacing: "0.2px" }}>{p}</span>
                  </button>
                );
              })}
              {/* Ramadan: a sixth "Fast" dot in the same row — no added height.
                  Always tappable (a fast is logged for the day being fasted). */}
              {showFastDot && (
                <button
                  type="button"
                  onClick={toggleFast}
                  aria-pressed={fastDone}
                  aria-label={fastDone ? "Fast — logged, tap to unlog" : "Fast — tap to log today's fast"}
                  title={fastDone ? "Fasting today" : "Log today's fast"}
                  style={{
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 8,
                    flex: 1, minWidth: 0, minHeight: 44, padding: "6px 2px",
                    background: "none", border: "none", borderRadius: "var(--border-radius-md)",
                    cursor: "pointer", transition: "background 0.15s ease",
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = "var(--color-background-secondary)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "none"; }}>
                  <span style={{
                    width: 12, height: 12, borderRadius: "50%",
                    background: fastDone ? "var(--noor)" : "transparent",
                    border: `2px solid ${fastDone ? "transparent" : tintA("var(--noor)", 55)}`,
                  }} />
                  <span style={{ fontSize: 11.5, color: fastDone ? "var(--text-secondary)" : "var(--text-muted)", fontWeight: fastDone ? 600 : 400, letterSpacing: "0.2px" }}>Fast</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* RIGHT — focus ring, the one primary action, istiqāmah streak */}
        <div className="nowcard-hero-r">
          {/* Focus ring — today's minutes vs the daily goal. A live pulse marks
              an in-progress session so the running state is glanceable here too. */}
          <button
            onClick={onOpenFocus}
            className="nowcard-ring"
            aria-label={pomRunning ? `Focus session running — ${fmtTime(pomSeconds)} left` : `Focus ${focusMins} of ${focusGoal} minutes today`}
            style={{ background: "none", border: "none", boxShadow: "none", padding: 0, cursor: "pointer", position: "relative", width: 78, height: 78 }}>
            {pomRunning && (
              <span aria-hidden className="nowcard-live-dot" style={{ position: "absolute", top: 1, left: "50%", marginLeft: -4, width: 8, height: 8, borderRadius: "50%", background: "var(--gold)", boxShadow: "0 0 6px var(--gold)" }} />
            )}
            <svg width="78" height="78" style={{ transform: "rotate(-90deg)" }}>
              <circle cx="39" cy="39" r="32" fill="none" stroke="var(--color-background-secondary)" strokeWidth="7" />
              <circle cx="39" cy="39" r="32" fill="none" stroke="var(--noor)" strokeWidth="7" strokeLinecap="round"
                strokeDasharray={RC} strokeDashoffset={RC * (1 - focusPct / 100)}
                style={{ transition: "stroke-dashoffset 0.5s ease" }} />
            </svg>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>
              <span className="serif" style={{ fontSize: 18, fontWeight: 600, color: focusPct >= 100 ? "var(--color-text-success)" : "var(--text-primary)" }}>{focusMins}</span>
              <span style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 3 }}>/ {focusGoal}m</span>
            </div>
          </button>

          <div style={{ width: "100%" }}>
            {/* Primary action */}
            <button className="btn-primary" onClick={cta.onClick} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cta.label}</span>
            </button>

            {/* Istiqāmah streak — the "don't break the chain" footer */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 14, fontSize: 13 }}>
              {streak > 0 ? (
                <>
                  <span style={{ display: "inline-flex", color: "var(--gold)" }}><Icon name="flame" size={15} /></span>
                  <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{streak}-day istiqāmah</span>
                  {!todayActive && (
                    <span style={{ color: "var(--color-text-warning)", fontWeight: 500 }}>· keep it alive today</span>
                  )}
                </>
              ) : (
                <span style={{ color: "var(--text-muted)", fontStyle: "italic", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Icon name="sprout" size={14} /> Begin your istiqāmah — one act today starts the chain
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
