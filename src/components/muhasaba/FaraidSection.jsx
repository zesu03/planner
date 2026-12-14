import { FARD_PRAYERS, VOLUNTARY_PRAYERS, PRAYER_COLORS, TARAWIH } from "../../lib/constants";
import { PrayerIcon } from "../icons";
import { goldA, S, ink, tintA } from "../../lib/styles";
import Section from "./Section";
import PageStepper from "./PageStepper";

// Pillar 1 — Fara'id (obligations): the day's fard + voluntary prayer pills
// (auto from prayerLog), Quran/dhikr entry, and a make-up plan note.
// (Moved out of views/Muhasaba.jsx during the Phase 5 modular refactor.)
//
// Ramadan: `fast` ({ done }) adds a "Fast" pill after the five fard — a
// Ramadan fast is an obligation too — and `onToggleFast` makes it tappable so
// a missed tap on the day can still be logged at night. `voluntaryPrayers`
// lists the nafl to show (Tarawih joins Tahajjud on Ramadan nights).
export default function FaraidSection({
  entry, updateEntry, dayPrayersDone, dayVoluntaryDone,
  voluntaryPrayers = VOLUNTARY_PRAYERS, fast = null, onToggleFast,
  // Quran tracker: a one-line progress summary ("212/604 · 14/day") and the
  // handler that opens the tracker dialog.
  quranSummary = "Quran tracker", onOpenQuran,
  // Tasbih counter: opener (passed only when the day is today); the day's
  // counted total (entry.dhikrCount) shows above the Dhikr box.
  onOpenTasbih,
}) {
  const dhikrCount = Math.max(0, Number(entry.dhikrCount) || 0);
  const noor = "var(--noor)";
  return (
    <Section n="1" title="Fara'id — Obligations" hint="The first thing accounted for on the Day of Judgement is the prayer." accent="#3faa7e">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {FARD_PRAYERS.map((p) => {
          const done = dayPrayersDone.includes(p);
          const pColor = PRAYER_COLORS[p];
          return (
            <span key={p} style={{
              // Not-prayed reads as a dashed outline at full-strength muted text —
              // it's a status, not a disabled control, so it must stay legible
              // (the old 0.6 opacity dropped it to ~3.3:1).
              ...S.pill(done ? pColor + "22" : "transparent", done ? ink(pColor) : "var(--text-muted)"),
              border: `${done ? "0.5px solid " + pColor + "66" : "1px dashed var(--color-border-secondary)"}`,
              display: "inline-flex", alignItems: "center", gap: 5,
            }}>
              <span style={{ display: "inline-flex", verticalAlign: "middle", marginRight: 4 }}><PrayerIcon name={p} size={15} /></span>{p}{done && <span> ✓</span>}
            </span>
          );
        })}
        {fast && (
          <button type="button" onClick={onToggleFast} disabled={!onToggleFast}
            aria-pressed={fast.done}
            aria-label={fast.done ? "Fasted — tap to unlog" : "Not logged as fasted — tap to log the fast"}
            style={{
              ...S.pill(fast.done ? tintA(noor, 14) : "transparent", fast.done ? ink(noor) : "var(--text-muted)"),
              border: fast.done ? `0.5px solid ${tintA(noor, 45)}` : "1px dashed var(--color-border-secondary)",
              display: "inline-flex", alignItems: "center", gap: 5,
              fontFamily: "inherit", lineHeight: "inherit", minHeight: 0, boxShadow: "none",
              cursor: onToggleFast ? "pointer" : "default",
            }}>
            <span style={{ display: "inline-flex", verticalAlign: "middle", marginRight: 4 }}><PrayerIcon name="Fast" size={15} /></span>Fast{fast.done && <span> ✓</span>}
          </button>
        )}
      </div>

      {/* Voluntary night prayer (Tahajjud and any other nafl) — quiet
          line below the fard pills, so the user sees their voluntary
          effort alongside the obligations when reviewing the day. */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 14, fontSize: 13 }}>
        <span style={{ color: "var(--text-muted)", letterSpacing: "0.3px" }}>Voluntary:</span>
        {voluntaryPrayers.map((p) => {
          const done = dayVoluntaryDone.includes(p);
          const pColor = PRAYER_COLORS[p] || "var(--gold)";
          return (
            <span key={p} style={{
              ...S.pill(done ? pColor + "22" : "transparent", done ? ink(pColor) : "var(--text-muted)"),
              border: `${done ? "0.5px solid " + pColor + "66" : "1px dashed var(--color-border-secondary)"}`,
              display: "inline-flex", alignItems: "center", gap: 5,
            }}>
              <span style={{ display: "inline-flex", verticalAlign: "middle", marginRight: 4 }}><PrayerIcon name={p} size={15} /></span>{p}{done && <span> ✓</span>}
            </span>
          );
        })}
        {dayVoluntaryDone.length === 0 && (
          <span style={{ color: "var(--text-muted)", fontStyle: "italic" }}>
            {voluntaryPrayers.includes(TARAWIH)
              ? "none tonight — Tarawih is after Isha"
              : "none tonight — Tahajjud is in the last third of the night"}
          </span>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "end", marginBottom: 10 }}>
        {/* Quran — a page counter; the summary link opens the tracker
            (progress, target, note). Same height as the old text box. */}
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
            <label htmlFor="muhasaba-quran" style={{ fontSize: 13, color: "var(--text-secondary)", flexShrink: 0 }}>Quran</label>
            {onOpenQuran && (
              <button type="button" onClick={onOpenQuran} aria-haspopup="dialog" title="Open the Quran tracker"
                style={{
                  minWidth: 0, minHeight: 0, padding: 0, background: "transparent", border: "none", boxShadow: "none",
                  fontSize: 12, fontWeight: 600, color: "var(--gold)", cursor: "pointer",
                  whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                }}>
                {quranSummary} ›
              </button>
            )}
          </div>
          <PageStepper id="muhasaba-quran" value={entry.quranRead || 0} onChange={(n) => updateEntry({ quranRead: n })} />
        </div>
        {/* Dhikr — the tasbih link sits in the empty space above the box
            (level with the Quran label), so the row keeps its height. */}
        <div>
          <div style={{ textAlign: "right", marginBottom: 4, minHeight: 18, fontSize: 12, lineHeight: "18px" }}>
            {onOpenTasbih ? (
              <button type="button" onClick={onOpenTasbih} aria-haspopup="dialog" title="Open the tasbih counter"
                style={{
                  minWidth: 0, minHeight: 0, padding: 0, background: "transparent", border: "none", boxShadow: "none",
                  fontSize: 12, fontWeight: 600, color: "var(--gold)", cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit",
                }}>
                {dhikrCount ? `${dhikrCount} counted` : "Tasbih"} ›
              </button>
            ) : dhikrCount > 0 && (
              <span style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{dhikrCount} counted</span>
            )}
          </div>
          <label style={{
            display: "flex", alignItems: "center", gap: 7, fontSize: 14,
            color: "var(--text-secondary)", cursor: "pointer",
            padding: "10px 12px", background: "var(--color-background-secondary)",
            border: `0.5px solid ${entry.dhikr ? goldA(60) : "var(--color-border-tertiary)"}`,
            borderRadius: "var(--border-radius-md)",
          }}>
            <input type="checkbox" checked={!!entry.dhikr}
              onChange={(e) => updateEntry({ dhikr: e.target.checked })}
              style={{ width: "auto", margin: 0 }} />
            Dhikr today
          </label>
        </div>
      </div>
      <label style={{ fontSize: 13, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Did I miss anything? Make-up plan</label>
      <textarea rows={2} value={entry.makeupNote}
        onChange={(e) => updateEntry({ makeupNote: e.target.value })}
        placeholder="e.g. missed Asr — qaza after Maghrib."
        style={{ width: "100%", resize: "vertical", boxSizing: "border-box" }} />
    </Section>
  );
}
