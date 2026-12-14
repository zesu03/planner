import { useCallback, useEffect, useRef, useState } from "react";
import {
  TASBIH_PRESETS, presetById, newTasbihSession, restoreTasbihSession, tasbihTap, tasbihUndo, tasbihReset,
} from "../lib/tasbih";
import { todayStr } from "../lib/dates";
import { haptic } from "../lib/feedback";
import { goldA } from "../lib/styles";
import { Icon } from "./icons";

// Full-screen tasbih counter. One big tap target; the live session survives a
// reload (localStorage) and taps are saved to today's muhasaba entry in
// batches — at the end of each set, on close and when the app is hidden —
// via `onCommit(n, day)`. Feedback is haptic only: this is used in the
// masjid, so it never plays a sound.
export const TASBIH_STORAGE_KEY = "aakhirah_tasbih_v1";

function readStored() {
  try { return localStorage.getItem(TASBIH_STORAGE_KEY); } catch { return null; }
}
function writeStored(s) {
  try { localStorage.setItem(TASBIH_STORAGE_KEY, JSON.stringify(s)); } catch { /* private mode / quota */ }
}

const RING = 2 * Math.PI * 46; // circumference of the r=46 progress ring (viewBox 100)

// Visually hidden but read by screen readers.
const SR_ONLY = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

const chromeBtn = {
  minHeight: 0, minWidth: 0, boxShadow: "none", fontFamily: "inherit", cursor: "pointer",
};

export default function TasbihCounter({ onClose, onCommit, todayCount = 0 }) {
  // ── session state: a ref is the source of truth so batch saves on
  // hide/unmount never read a stale render. ──
  const initRef = useRef(null);
  if (!initRef.current) initRef.current = restoreTasbihSession(readStored(), todayStr());
  const [session, setSessionState] = useState(initRef.current.session);
  const sessionRef = useRef(session);
  const carryRef = useRef(initRef.current.carry);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const [announce, setAnnounce] = useState("");
  const tapRef = useRef(null);
  const dialogRef = useRef(null);

  const setSession = useCallback((s) => {
    sessionRef.current = s;
    setSessionState(s);
    writeStored(s);
  }, []);

  // Save any unsaved taps. Idempotent: pending is zeroed synchronously.
  const flush = useCallback(() => {
    const s = sessionRef.current;
    if (s.pending > 0) {
      onCommitRef.current?.(s.pending, s.day);
      setSession({ ...s, pending: 0 });
    }
  }, [setSession]);

  // On open: save taps left over from an earlier session (killed app,
  // yesterday's count); on hide and on close: save what's pending.
  useEffect(() => {
    const carry = carryRef.current;
    carryRef.current = null;
    if (carry) onCommitRef.current?.(carry.count, carry.day);
    flush();
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  // Keep the screen awake while counting (where supported).
  useEffect(() => {
    let lock = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        if (document.visibilityState !== "visible" || !navigator.wakeLock) return;
        const l = await navigator.wakeLock.request("screen");
        if (cancelled) l.release?.(); else lock = l;
      } catch { /* denied / unsupported */ }
    };
    acquire();
    const onVis = () => { if (document.visibilityState === "visible") acquire(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      try { lock?.release?.(); } catch { /* already released */ }
    };
  }, []);

  // Dialog plumbing: lock page scroll, focus the tap target, Escape closes,
  // Tab stays inside, focus returns to the opener.
  useEffect(() => {
    const prevFocus = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    tapRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose?.(); return; }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const items = dialogRef.current.querySelectorAll("button:not(:disabled)");
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
    };
  }, [onClose]);

  const preset = presetById(session.presetId);
  const step = preset.steps[session.step];
  const target = step.target;
  const today = todayStr();
  const shownToday = todayCount + (session.day === today ? session.pending : 0);

  const tap = () => {
    let s = sessionRef.current;
    // Counting past midnight: close out the old day, keep the preset.
    if (s.day !== today) {
      if (s.pending > 0) onCommitRef.current?.(s.pending, s.day);
      s = newTasbihSession(today, s.presetId);
    }
    const { session: next, event } = tasbihTap(s);
    setSession(next);
    if (event === "tap") haptic(8);
    else if (event === "step") {
      haptic([0, 22, 50, 22]);
      const nx = presetById(next.presetId).steps[next.step];
      setAnnounce(`${nx.tr}, ${nx.target}`);
      flush();
    } else if (event === "done") {
      haptic([0, 30, 60, 30, 60, 60]);
      setAnnounce(`${preset.label} complete`);
      flush();
    }
  };

  const undo = () => { setSession(tasbihUndo(sessionRef.current)); haptic(5); };
  const reset = () => { setSession(tasbihReset(sessionRef.current)); setAnnounce("Count reset"); };
  const choose = (id) => {
    if (id === sessionRef.current.presetId) return;
    setSession(tasbihReset(sessionRef.current, id));
    const p = presetById(id);
    setAnnounce(`${p.label}${p.steps[0].target ? `, ${p.steps[0].target}` : ""}`);
  };

  const shown = session.done ? target : session.count;
  const frac = target ? Math.min(1, shown / target) : 0;
  const multi = preset.steps.length > 1;

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Tasbih counter"
      style={{
        position: "fixed", inset: 0, zIndex: 1100, background: "var(--bg-primary)", color: "var(--text-primary)",
        display: "flex", flexDirection: "column",
        padding: "max(12px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom))",
        overflow: "auto",
      }}>
      {/* Top bar: close · title · today's total */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 8, maxWidth: 560, width: "100%", margin: "0 auto" }}>
        <div>
          <button type="button" onClick={onClose} aria-label="Close tasbih"
            style={{ ...chromeBtn, width: 40, height: 40, padding: 0, borderRadius: 99, display: "grid", placeItems: "center",
              background: "transparent", border: "1px solid var(--color-border-secondary)", color: "var(--text-secondary)", fontSize: 20, lineHeight: 1 }}>
            ×
          </button>
        </div>
        <div className="serif" style={{ fontSize: 18, fontWeight: 600 }}>Tasbih</div>
        <div style={{ textAlign: "right", fontSize: 13, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
          Today <strong style={{ color: "var(--text-primary)", fontWeight: 600 }}>{shownToday}</strong>
        </div>
      </div>

      {/* Presets */}
      <div role="group" aria-label="Dhikr" style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6, padding: "14px 0 0", maxWidth: 560, width: "100%", margin: "0 auto" }}>
        {TASBIH_PRESETS.map((p) => {
          const on = p.id === session.presetId;
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => choose(p.id)}
              style={{ ...chromeBtn, flexShrink: 0, padding: "7px 13px", borderRadius: 99, fontSize: 13, fontWeight: on ? 600 : 500, whiteSpace: "nowrap",
                background: on ? goldA(16) : "transparent", color: on ? "var(--gold)" : "var(--text-secondary)",
                border: `1px solid ${on ? goldA(55) : "var(--color-border-secondary)"}` }}>
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Steps of a sequence (After prayer: 33 · 33 · 34) as one segmented
          bar — each segment fills as its step is counted. */}
      {multi && (
        <ol aria-label="Sequence" style={{ listStyle: "none", margin: "14px auto 0", padding: 0, width: "100%", maxWidth: 420,
          display: "grid", gridTemplateColumns: `repeat(${preset.steps.length}, 1fr)`, gap: 8 }}>
          {preset.steps.map((st, i) => {
            const past = session.done || i < session.step;
            const cur = !session.done && i === session.step;
            const fill = past ? 1 : cur ? session.count / st.target : 0;
            return (
              <li key={i} aria-current={cur ? "step" : undefined} style={{ minWidth: 0, textAlign: "center" }}>
                <div aria-hidden="true" style={{ height: 4, borderRadius: 99, background: "var(--color-border-tertiary)", overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${fill * 100}%`, borderRadius: 99, background: "var(--gold)", transition: "width .18s ease" }} />
                </div>
                <div style={{ marginTop: 6, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                  color: cur ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: cur ? 600 : 400 }}>
                  {st.tr}<span style={SR_ONLY}> {st.target}{past ? ", done" : ""}</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {/* The tap target */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: 300, padding: "12px 0" }}>
        <button ref={tapRef} type="button" onClick={tap}
          aria-label={session.done
            ? `${preset.label} complete. Tap to begin again`
            : `Count ${step.tr}: ${session.count}${target ? ` of ${target}` : ""}`}
          style={{
            ...chromeBtn, position: "relative", width: "min(78vw, 46vh, 340px)", aspectRatio: "1 / 1", padding: 0,
            borderRadius: "50%", border: "none", background: goldA(6), color: "var(--text-primary)",
            touchAction: "manipulation", userSelect: "none", WebkitUserSelect: "none", WebkitTapHighlightColor: "transparent",
          }}>
          <svg viewBox="0 0 100 100" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", transform: "rotate(-90deg)" }}>
            <circle cx="50" cy="50" r="46" fill="none" stroke="var(--color-border-tertiary)" strokeWidth="2" />
            {target && (
              <circle cx="50" cy="50" r="46" fill="none" stroke="var(--gold)" strokeWidth="2.6" strokeLinecap="round"
                strokeDasharray={RING} strokeDashoffset={RING * (1 - frac)}
                style={{ transition: "stroke-dashoffset .18s ease" }} />
            )}
          </svg>
          <span style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", padding: "0 14%" }}>
            {step.ar && <span className="arabic" style={{ fontSize: "clamp(22px, 6vw, 30px)", lineHeight: 1.5, color: "var(--gold)" }}>{step.ar}</span>}
            <span className="serif" style={{ fontSize: "clamp(54px, 17vw, 84px)", fontWeight: 600, lineHeight: 1.05, fontVariantNumeric: "tabular-nums" }}>
              {shown}
            </span>
            <span style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 2 }}>
              {session.done ? "Complete ✓" : target ? `of ${target}` : "tap to count"}
            </span>
          </span>
        </button>
        <div style={{ marginTop: 18, textAlign: "center", maxWidth: 360 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{step.tr}</div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)", marginTop: 2 }}>
            {session.done ? "Tap the circle to begin another round" : step.en}
          </div>
        </div>
      </div>

      {/* Undo / reset */}
      <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
        <button type="button" onClick={undo} disabled={session.done || session.count === 0}
          style={{ ...chromeBtn, padding: "9px 18px", borderRadius: 99, fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6,
            background: "transparent", border: "1px solid var(--color-border-secondary)", color: "var(--text-secondary)" }}>
          <Icon name="undo" size={15} /> Undo
        </button>
        <button type="button" onClick={reset} disabled={session.step === 0 && session.count === 0 && !session.done}
          style={{ ...chromeBtn, padding: "9px 18px", borderRadius: 99, fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6,
            background: "transparent", border: "1px solid var(--color-border-secondary)", color: "var(--text-secondary)" }}>
          <Icon name="reset" size={15} /> Reset
        </button>
      </div>
      <div aria-live="polite" style={SR_ONLY}>
        {announce}
      </div>
    </div>
  );
}
