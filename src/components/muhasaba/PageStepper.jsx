// − N + page counter for Quran reading. Used in the Muhasaba Quran box and the
// Quran tracker dialog. Typing a number works too (the field selects on focus
// so a new count replaces the old one). Writes go through `onChange(n)`.
import { MAX_MUSHAF_PAGES } from "../../lib/quran";

export default function PageStepper({ id, value = 0, onChange, unit = "pages" }) {
  const n = Number(value) || 0;
  const set = (v) => onChange(Math.max(0, Math.min(MAX_MUSHAF_PAGES, Math.floor(Number(v) || 0))));
  // Inline overrides of the global button/input styles (mobile min-height 44,
  // padding, shadow) so the group sits at the same 42px as a text input.
  const btn = {
    width: 40, minHeight: 0, padding: 0, flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 18, lineHeight: 1, borderRadius: 0, border: "none", boxShadow: "none",
    background: "transparent", color: "var(--text-secondary)",
  };
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <div style={{
        display: "inline-flex", alignItems: "stretch", height: 42,
        border: "1px solid var(--input-border)", borderRadius: "var(--border-radius-md)",
        background: "var(--input-bg)", overflow: "hidden",
      }}>
        <button type="button" aria-label="One page fewer" disabled={n <= 0} onClick={() => set(n - 1)} style={btn}>−</button>
        <input id={id} type="text" inputMode="numeric" value={n}
          aria-label="Pages read"
          onFocus={(e) => e.target.select()}
          onChange={(e) => set(e.target.value.replace(/\D/g, ""))}
          style={{
            width: 52, minWidth: 0, padding: 0, margin: 0, textAlign: "center",
            fontSize: 16, fontWeight: 600, fontVariantNumeric: "tabular-nums",
            color: n > 0 ? "var(--text-primary)" : "var(--text-muted)",
            background: "transparent", border: "none", borderRadius: 0, boxShadow: "none",
            borderLeft: "0.5px solid var(--color-border-tertiary)", borderRight: "0.5px solid var(--color-border-tertiary)",
          }} />
        <button type="button" aria-label="One page more" onClick={() => set(n + 1)} style={btn}>+</button>
      </div>
      {unit && <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{unit}</span>}
    </div>
  );
}
