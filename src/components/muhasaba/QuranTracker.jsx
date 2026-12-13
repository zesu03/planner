// Quran tracker — the dialog behind the Muhasaba Quran box. Shows progress
// toward the user's target, the day's pages (stepper + optional note), the
// last 7 days, and the target itself, which the user sets: finish N pages by
// a date (a khatm, with the daily quota derived) or a plain pages-per-day.
// Presentational: data + writes come in as props (see views/Muhasaba.jsx);
// the maths lives in lib/quran.js.
import { useEffect, useState } from "react";
import Modal from "../Modal";
import { Icon } from "../icons";
import PageStepper from "./PageStepper";
import {
  quranProgress, nextQuranGoal, freshKhatm, normalizeQuranGoal, daysBetween,
  MUSHAF_PAGES, MAX_MUSHAF_PAGES, DAILY_PRESETS,
} from "../../lib/quran";
import { nextEidAlFitr } from "../../lib/ramadan";
import { addDaysToStr } from "../../lib/dates";
import { goldA, noorA } from "../../lib/styles";

const dateOf = (ymd) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(y, m - 1, d); };
const fmtDay = (ymd) => dateOf(ymd).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const fmtAvg = (n) => String(Math.round(n * 10) / 10);
const eyebrow = { fontSize: 11, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", color: "var(--text-muted)" };
const divider = { borderTop: "0.5px solid var(--color-border-tertiary)", margin: "16px 0" };
const fieldLabel = { fontSize: 13, color: "var(--text-secondary)", display: "block", marginBottom: 4 };
const chip = (on) => ({
  fontSize: 13, padding: "5px 11px", minHeight: 0, borderRadius: 99, cursor: "pointer", boxShadow: "none",
  background: on ? "var(--gold)" : "var(--color-background-secondary)",
  border: `0.5px solid ${on ? "var(--gold)" : "var(--color-border-tertiary)"}`,
  color: on ? "var(--on-accent)" : "var(--text-primary)", fontWeight: on ? 600 : 500,
});

export default function QuranTracker({ open, onClose, day, today, entry, updateEntry, muhasaba, goal, setGoal, hijriOffset = 0 }) {
  const p = quranProgress(goal, muhasaba, today);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!open) setEditing(false); }, [open]);
  const showForm = editing || !p.goal;
  const isToday = day === today;

  const save = (draft) => { setGoal(nextQuranGoal(goal, draft, today)); setEditing(false); };
  const startAgain = () => { setGoal(freshKhatm(goal, muhasaba, today)); setEditing(true); };

  return (
    <Modal open={open} onClose={onClose} title="Quran tracker" maxWidth={560}>
      <Progress p={p} onStartAgain={startAgain} />

      <div style={divider} />
      <div style={{ ...eyebrow, marginBottom: 8 }}>{isToday ? "Today" : `Pages on ${fmtDay(day)}`}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
        <PageStepper id="quran-tracker-read" value={entry.quranRead || 0} onChange={(n) => updateEntry({ quranRead: n })}
          unit={isToday && p.dailyTarget > 0 ? "" : "pages"} />
        {isToday && p.dailyTarget > 0 && (
          <span style={{ fontSize: 13, color: p.metToday ? "var(--color-text-success)" : "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 5 }}>
            {p.metToday
              ? <><Icon name="check" size={13} /> {p.dailyTarget}-page target met</>
              : `of ${p.dailyTarget} page${p.dailyTarget === 1 ? "" : "s"} for today`}
          </span>
        )}
      </div>
      <input value={entry.quranPages || ""} onChange={(e) => updateEntry({ quranPages: e.target.value })}
        aria-label="What did you read? (optional)"
        placeholder="What did you read? e.g. Surah Al-Mulk (optional)"
        style={{ width: "100%", boxSizing: "border-box" }} />

      <div style={divider} />
      <WeekBars last7={p.last7} target={p.dailyTarget} today={today} />

      <div style={divider} />
      {showForm ? (
        <TargetForm goal={goal} today={today} todayRead={p.todayRead} hijriOffset={hijriOffset}
          onSave={save}
          onCancel={p.goal ? () => setEditing(false) : null}
          onRemove={p.goal ? () => { setGoal(null); setEditing(false); } : null} />
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ ...eyebrow, marginBottom: 3 }}>Target</div>
            <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>{describeGoal(p.goal)}</div>
          </div>
          <button type="button" onClick={() => setEditing(true)} style={{ fontSize: 13, padding: "6px 14px", whiteSpace: "nowrap" }}>Change</button>
        </div>
      )}
    </Modal>
  );
}

function describeGoal(g) {
  if (g.mode === "daily") return `${g.perDay} page${g.perDay === 1 ? "" : "s"} a day`;
  const from = g.startPage > 1 ? ` from page ${g.startPage}` : "";
  return `${g.totalPages} pages${from}${g.deadline ? ` by ${fmtDay(g.deadline)}` : ", no deadline"}`;
}

function Meter({ pct, met }) {
  return (
    <div style={{ height: 6, background: "var(--color-background-secondary)", borderRadius: 99, overflow: "hidden", margin: "10px 0 10px" }}>
      <div style={{ height: "100%", width: `${Math.min(100, pct)}%`, background: met ? "var(--color-text-success)" : "var(--gold)", borderRadius: 99, transition: "width 0.4s ease" }} />
    </div>
  );
}

function Progress({ p, onStartAgain }) {
  const big = { fontSize: 28, fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums", lineHeight: 1 };
  const line = { fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 };
  if (!p.goal) {
    return (
      <div style={line}>
        Set a target below — finish the Quran (or part of it) by a date, or read a set number of pages each day.
      </div>
    );
  }
  if (p.goal.mode === "daily") {
    return (
      <div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span className="serif" style={big}>{p.todayRead}</span>
          <span style={{ fontSize: 14, color: "var(--text-muted)" }}>/ {p.dailyTarget} pages today</span>
        </div>
        <Meter pct={(p.todayRead / p.dailyTarget) * 100} met={p.metToday} />
        <div style={line}>Last 7 days: {fmtAvg(p.avg)} pages a day on average.</div>
      </div>
    );
  }
  const g = p.goal;
  let plan;
  if (p.complete) plan = "Khatm complete — al-ḥamdu lillāh.";
  else if (p.overdue) plan = `The deadline (${fmtDay(g.deadline)}) has passed — set a new one below.`;
  else if (p.dailyTarget != null) plan = `${p.dailyTarget} page${p.dailyTarget === 1 ? "" : "s"} a day finishes it by ${fmtDay(g.deadline)}.`;
  else plan = "No deadline — set one to get a daily amount.";
  let pace = null;
  if (!p.complete) {
    if (p.finishEta) {
      const verdict = g.deadline && !p.overdue ? (p.onTrack ? " — on track." : " — after your deadline.") : ".";
      pace = `At your recent pace (${fmtAvg(p.avg)} a day) you'd finish around ${fmtDay(p.finishEta)}${verdict}`;
    } else {
      pace = "No pages logged in the last week yet.";
    }
  }
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span className="serif" style={big}>{p.position}</span>
          <span style={{ fontSize: 14, color: "var(--text-muted)" }}>/ {g.totalPages} pages</span>
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: p.complete ? "var(--color-text-success)" : "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>{p.pct}%</span>
      </div>
      <Meter pct={p.pct} met={p.complete} />
      <div style={line}>{plan}</div>
      {pace && <div style={{ ...line, color: "var(--text-muted)" }}>{pace}</div>}
      {p.complete && (
        <button type="button" onClick={onStartAgain} className="btn-primary" style={{ marginTop: 10, padding: "8px 16px" }}>Start a new khatm</button>
      )}
    </div>
  );
}

// Last 7 days as bars over a baseline with a dashed line at the daily target
// — the same visual language as the Focus tab's week strip.
function WeekBars({ last7, target, today }) {
  const total = last7.reduce((s, d) => s + d.pages, 0);
  const t = target > 0 ? target : 0;
  const plotMax = Math.max(t * 1.15, ...last7.map((d) => d.pages), 1);
  const linePct = t > 0 ? Math.min(94, (t / plotMax) * 100) : 0;
  const wd = (ymd) => dateOf(ymd).toLocaleDateString("en", { weekday: "short" });
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 10 }}>
        <span style={eyebrow}>Last 7 days</span>
        <span style={{ fontSize: 12, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>{total} page{total === 1 ? "" : "s"}</span>
      </div>
      <div role="img" aria-label={`Pages read, last 7 days: ${last7.map((d) => `${wd(d.day)} ${d.pages}`).join(", ")}`}
        style={{ position: "relative", height: 56 }}>
        {linePct > 0 && (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: `${linePct}%`, borderTop: `1px dashed ${noorA(55)}`, pointerEvents: "none" }} />
        )}
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 1, background: "var(--color-border-tertiary)" }} />
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "flex-end", gap: 6 }}>
          {last7.map((d) => {
            const hit = t > 0 ? d.pages >= t : d.pages > 0;
            const h = Math.max(4, (d.pages / plotMax) * 100);
            return (
              <div key={d.day} title={`${fmtDay(d.day)} · ${d.pages ? `${d.pages} page${d.pages === 1 ? "" : "s"}` : "none"}`}
                style={{ flex: 1, alignSelf: "stretch", display: "flex", alignItems: "flex-end", borderRadius: 6, background: d.day === today ? goldA(9) : "transparent" }}>
                <div style={{
                  width: "100%",
                  height: d.pages > 0 ? `${h}%` : 3,
                  background: d.pages > 0 ? (hit ? "var(--gold)" : goldA(30)) : goldA(15),
                  borderRadius: d.pages > 0 ? "4px 4px 0 0" : 99,
                  transition: "height 0.4s ease",
                }} />
              </div>
            );
          })}
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 7 }} aria-hidden>
        {last7.map((d) => (
          <div key={d.day} style={{ flex: 1, textAlign: "center", fontSize: 11, color: d.day === today ? "var(--gold)" : "var(--text-muted)", fontWeight: d.day === today ? 700 : 400 }}>
            {dateOf(d.day).toLocaleDateString("en", { weekday: "narrow" })}
          </div>
        ))}
      </div>
    </div>
  );
}

function TargetForm({ goal, today, todayRead, hijriOffset, onSave, onCancel, onRemove }) {
  const g = normalizeQuranGoal(goal);
  const eid = nextEidAlFitr(today, hijriOffset);
  // A fresh target defaults to Eid when Ramadan is near, else 30 days out.
  const fallbackDeadline = eid && daysBetween(today, eid) <= 120 ? eid : addDaysToStr(today, 29);
  const [mode, setMode] = useState(g?.mode || "khatm");
  const [totalPages, setTotalPages] = useState(String(g?.totalPages || MUSHAF_PAGES));
  const [startPage, setStartPage] = useState(String(g?.startPage || 1));
  const [deadline, setDeadline] = useState(g ? g.deadline || "" : fallbackDeadline);
  const [perDay, setPerDay] = useState(String(g?.perDay || 5));

  const num = (s, min, max, fb) => { const n = Math.floor(Number(s)); return Number.isFinite(n) && n >= min ? Math.min(max, n) : fb; };
  const total = num(totalPages, 1, MAX_MUSHAF_PAGES, MUSHAF_PAGES);
  const draft = {
    mode,
    totalPages: total,
    startPage: num(startPage, 1, total, 1),
    deadline: mode === "khatm" ? deadline || null : null,
    perDay: num(perDay, 1, MAX_MUSHAF_PAGES, 5),
  };
  const countsToday = todayRead > 0 && nextQuranGoal(goal, draft, today).startDate <= today;
  const presets = [
    eid && { label: `By Eid · ${dateOf(eid).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, value: eid },
    { label: "30 days", value: addDaysToStr(today, 29) },
    { label: "60 days", value: addDaysToStr(today, 59) },
    { label: "No deadline", value: "" },
  ].filter(Boolean);

  return (
    <div>
      <div style={{ ...eyebrow, marginBottom: 8 }}>{g ? "Change target" : "Set a target"}</div>
      <div role="group" aria-label="Target type" style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {[["khatm", "Finish by a date"], ["daily", "Pages per day"]].map(([m, label]) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} style={chip(mode === m)}>{label}</button>
        ))}
      </div>

      {mode === "khatm" ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            <div>
              <label htmlFor="quran-total" style={fieldLabel}>Pages in your mushaf</label>
              <input id="quran-total" type="text" inputMode="numeric" value={totalPages}
                onChange={(e) => setTotalPages(e.target.value.replace(/\D/g, ""))}
                style={{ width: "100%", boxSizing: "border-box" }} />
            </div>
            <div>
              <label htmlFor="quran-start" style={fieldLabel}>Start from page</label>
              <input id="quran-start" type="text" inputMode="numeric" value={startPage}
                onChange={(e) => setStartPage(e.target.value.replace(/\D/g, ""))}
                style={{ width: "100%", boxSizing: "border-box" }} />
            </div>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", margin: "-6px 0 12px" }}>
            604 is the standard Madani mushaf. Start from 1 for a full khatm, or from where you are now.
          </div>
          <label htmlFor="quran-deadline" style={fieldLabel}>Finish by</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {presets.map((pr) => (
              <button key={pr.label} type="button" aria-pressed={deadline === pr.value} onClick={() => setDeadline(pr.value)} style={chip(deadline === pr.value)}>{pr.label}</button>
            ))}
          </div>
          <input id="quran-deadline" type="date" value={deadline} min={today}
            onChange={(e) => setDeadline(e.target.value)}
            style={{ width: "100%", boxSizing: "border-box" }} />
        </>
      ) : (
        <>
          <label htmlFor="quran-perday" style={fieldLabel}>Pages a day</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {DAILY_PRESETS.map((n) => (
              <button key={n} type="button" aria-pressed={draft.perDay === n} onClick={() => setPerDay(String(n))} style={chip(draft.perDay === n)}>
                {n === 20 ? "20 · a juz" : n}
              </button>
            ))}
            <input id="quran-perday" type="text" inputMode="numeric" value={perDay}
              onChange={(e) => setPerDay(e.target.value.replace(/\D/g, ""))}
              style={{ width: 72, boxSizing: "border-box", textAlign: "center" }} />
          </div>
        </>
      )}

      {countsToday && (
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 10 }}>
          The {todayRead} page{todayRead === 1 ? "" : "s"} you logged today count toward this target.
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
        <button type="button" className="btn-primary" onClick={() => onSave(draft)} style={{ padding: "8px 18px" }}>Save target</button>
        {onCancel && <button type="button" onClick={onCancel} style={{ fontSize: 14, padding: "8px 14px" }}>Cancel</button>}
        {onRemove && (
          <button type="button" onClick={onRemove}
            style={{ marginLeft: "auto", fontSize: 13, padding: "6px 4px", minHeight: 0, background: "transparent", border: "none", boxShadow: "none", color: "var(--color-text-danger)" }}>
            Remove target
          </button>
        )}
      </div>
    </div>
  );
}
