import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ink, INK_KEYS } from "./styles";
import { PRAYER_COLORS, CAT_COLORS } from "./constants";

// Guards the --ink-* contract: every categorical colour has a text-safe
// variant in BOTH themes, and each one clears WCAG AA (4.5:1) on every
// surface text sits on in that theme. Adding a swatch or retuning a surface
// without regenerating the inks fails here instead of shipping unreadable text.

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
function themeVars(selector) {
  const start = css.indexOf("{", css.indexOf(selector));
  let depth = 0, end = start;
  for (; end < css.length; end++) {
    if (css[end] === "{") depth++;
    else if (css[end] === "}" && --depth === 0) break;
  }
  const vars = {};
  for (const m of css.slice(start + 1, end).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}
const dark = themeVars(':root, [data-theme="dark"]');
const light = { ...dark, ...themeVars('[data-theme="light"] {') };

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mixRgb = (a, b, p) => a.map((c, i) => c * p + b[i] * (1 - p));
const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const resolve = (vars, v) => { const m = /^var\(--([\w-]+)\)$/.exec(v); return m ? resolve(vars, vars[m[1]]) : v; };

describe("ink tokens", () => {
  for (const [name, vars] of [["dark", dark], ["light", light]]) {
    const surfaces = ["bg-card", "bg-primary", "color-background-secondary"].map((k) => resolve(vars, vars[k]));
    it(`every palette colour has a ${name}-mode ink that clears 4.5:1`, () => {
      const swatches = Object.fromEntries(
        Object.entries({ ...PRAYER_COLORS, ...CAT_COLORS }).map(([k, v]) => [k.toLowerCase(), v]),
      );
      for (const key of INK_KEYS) {
        const value = vars[`ink-${key}`];
        expect(value, `--ink-${key} missing in ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
        // Plus the swatch's own 20% tint over the card — pills, done-boxes and
        // qaza rows put the ink on exactly that.
        const tint = toHex(mixRgb(rgb(swatches[key]), rgb(surfaces[0]), 0.2));
        for (const s of [...surfaces, tint]) {
          expect(contrast(value, s), `--ink-${key} on ${s} (${name})`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`--noor-ink reads as text in ${name} mode (incl. on its own 15% tint)`, () => {
      const value = resolve(vars, vars["noor-ink"]);
      const noor = resolve(vars, vars["noor"]);
      const tint = toHex(mixRgb(rgb(noor), rgb(surfaces[0]), 0.15));
      for (const s of [...surfaces, tint]) {
        expect(contrast(value, s), `--noor-ink on ${s} (${name})`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("maps palette colours to their token and passes anything else through", () => {
    expect(ink(PRAYER_COLORS.Fajr)).toBe("var(--ink-fajr)");
    expect(ink(CAT_COLORS.Health.toUpperCase())).toBe("var(--ink-health)");
    expect(ink("var(--gold)")).toBe("var(--gold)");
    expect(ink("#123456")).toBe("#123456");
    expect(ink(undefined)).toBeUndefined();
  });
});
