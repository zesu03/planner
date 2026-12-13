// Inline style tokens used across views.
import { PRAYER_COLORS, CAT_COLORS } from "./constants";
//
// THEME-AWARE GOLD
// ----------------
// CSS doesn't let you concatenate a CSS variable with a hex-alpha suffix.
// The primary accent (--gold, now Sand & Jade) is jade `#7cc39d` in dark
// mode and emerald `#2f6b53` in light mode. The old approach — exporting a
// single hex and doing `gold + "55"` — painted one theme's accent onto the
// other's background. Wrong colour on the wrong palette.
//
// `goldA(percent)` returns a `color-mix()` expression that blends the
// theme's current `--gold` with transparent. The CSS engine resolves
// `var(--gold)` per-theme, so the result tints correctly in both modes.
// Browser support: Chrome 111+, Safari 16.2+, Firefox 113+ (May 2023).
//
// `gold` is preserved for the rare case where a JS-side hex string is
// genuinely needed (e.g. SVG stroke attribute). Prefer `goldA(N)` or
// `"var(--gold)"` for everything else. NOTE: name kept for churn reasons,
// but the value is the Sand & Jade PRIMARY accent (jade), matching --gold.
export const gold = "#7cc39d";
// General-purpose opacity tint for ANY colour (hex, named, CSS var,
// color-mix). Replaces both the `gold + "55"` and the `pColor + "33"`
// patterns with a single helper that works for theme-aware tokens too.
export const tintA = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
export const goldA = (percent) => tintA("var(--gold)", percent);
// Noor — the cyan "light" accent (Midnight Noor palette). Theme-aware via
// the --noor token (deep teal in light mode). Use for secondary highlights.
export const noorA = (percent) => tintA("var(--noor)", percent);
export const goldLight = goldA(12);
// Text-safe ("ink") version of a categorical palette colour. PRAYER_COLORS /
// CAT_COLORS are fill colours — as TEXT most fail contrast in light mode (and
// Fajr/Tahajjud in dark). ink(c) maps a palette hex to its theme-aware
// --ink-* token (index.css); any other value (a CSS var, an unknown hex)
// passes through unchanged. Rule: fills/bars/dots/strokes keep the raw
// colour; text and icons sitting on a card go through ink().
const INK_BY_HEX = { "var(--noor)": "var(--noor-ink)" };
for (const [k, hex] of Object.entries({ ...PRAYER_COLORS, ...CAT_COLORS })) {
  INK_BY_HEX[hex.toLowerCase()] = `var(--ink-${k.toLowerCase()})`;
}
export const ink = (color) => (typeof color === "string" && INK_BY_HEX[color.toLowerCase()]) || color;
// Exposed for the contrast test.
export const INK_KEYS = [...Object.keys(PRAYER_COLORS), ...Object.keys(CAT_COLORS)].map((k) => k.toLowerCase());

// Text on a SOLID prayer-colour fill (PRAYER_COLORS). Fixed, not theme-aware:
// the swatches are the same mid-tones in both themes. Dark ink clears ≥4.3:1
// on all five; white fails on four (1.9:1 on Dhuhr's gold).
export const ON_PRAYER_COLOR = "#10160f";
// Convenience for the two-stop gradient used as a soft gold wash. Kept
// here so call sites stop hard-coding `rgba(201,168,76,...)` literals.
export const goldWashGradient = (angle = "135deg") =>
  `linear-gradient(${angle}, ${goldA(18)} 0%, ${goldA(6)} 100%)`;

export const S = {
  card: {
    background: "var(--bg-card)",
    border: "0.5px solid var(--color-border-tertiary)",
    borderRadius: "var(--border-radius-lg)",
    padding: "var(--card-padding)",
    boxShadow: "var(--shadow-card-rest)",
  },
  goldCard: {
    background: goldWashGradient(),
    border: `0.5px solid ${goldA(33)}`,
    borderRadius: "var(--border-radius-lg)",
    padding: "var(--card-padding)",
  },
  pill: (bg, color) => ({
    display: "inline-block",
    fontSize: "var(--font-size-sm)",
    padding: "3px 10px",
    borderRadius: 99,
    background: bg,
    color,
    fontWeight: "var(--fw-medium)",
    whiteSpace: "nowrap",
    letterSpacing: "var(--tracking-normal)",
  }),
  tab: (active) => ({
    fontSize: "var(--font-size-md)",
    fontWeight: active ? "var(--fw-semibold)" : "var(--fw-regular)",
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    borderBottom: active ? "2.5px solid var(--gold)" : "2.5px solid transparent",
    borderRadius: 0,
    padding: "9px 0",
    marginRight: 22,
    background: "none",
    borderTop: "none",
    borderLeft: "none",
    borderRight: "none",
    cursor: "pointer",
    letterSpacing: "var(--tracking-wide)",
    boxShadow: "none", // override the global button shadow inside the tab strip
  }),
  filterBtn: (active) => ({
    fontSize: "var(--font-size-base)",
    padding: "5px 16px",
    borderRadius: 99,
    background: active ? "var(--text-primary)" : "transparent",
    color: active ? "var(--bg-card)" : "var(--text-secondary)",
    border: "0.5px solid var(--color-border-secondary)",
    cursor: "pointer",
    boxShadow: "none", // small toggle chips don't need elevation
  }),
};
