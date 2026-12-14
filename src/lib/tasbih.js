// Tasbih (dhikr counter) — pure helpers, no React.
//
// The live session (which preset, which step, the count) is device-local
// (localStorage) so a reload mid-count loses nothing. Taps are saved to the
// day's muhasaba entry in batches — on finishing a set, on close, when the
// tab is hidden — as `muhasaba[day].dhikrCount` (a running daily total), and
// any saved count ticks the entry's `dhikr` box. `pending` is the number of
// taps not yet saved.
import { emptyMuhasabaEntry } from "./muhasaba";

// "After prayer" follows the hadith of Ka'b ibn 'Ujrah (Muslim 596):
// 33 tasbīḥ, 33 taḥmīd, 34 takbīr. Targets of null mean "count freely".
export const TASBIH_PRESETS = [
  {
    id: "after-salah", label: "After prayer", steps: [
      { ar: "سُبْحَانَ اللهِ", tr: "SubḥānAllāh", en: "Glory be to Allah", target: 33 },
      { ar: "الْحَمْدُ لِلَّهِ", tr: "Al-ḥamdu lillāh", en: "All praise is for Allah", target: 33 },
      { ar: "اللهُ أَكْبَرُ", tr: "Allāhu akbar", en: "Allah is the Greatest", target: 34 },
    ],
  },
  { id: "istighfar", label: "Istighfār", steps: [{ ar: "أَسْتَغْفِرُ اللهَ", tr: "Astaghfirullāh", en: "I seek Allah's forgiveness", target: 100 }] },
  { id: "tahlil", label: "Tahlīl", steps: [{ ar: "لَا إِلَٰهَ إِلَّا اللهُ", tr: "Lā ilāha illā Allāh", en: "There is no god but Allah", target: 100 }] },
  { id: "salawat", label: "Ṣalawāt", steps: [{ ar: "اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ", tr: "Allāhumma ṣalli ʿalā Muḥammad", en: "O Allah, send blessings upon Muhammad", target: 100 }] },
  { id: "free", label: "Free count", steps: [{ ar: null, tr: "Free count", en: "Count any dhikr", target: null }] },
];

export const presetById = (id) => TASBIH_PRESETS.find((p) => p.id === id) || TASBIH_PRESETS[0];

export const newTasbihSession = (day, presetId = TASBIH_PRESETS[0].id) =>
  ({ day, presetId: presetById(presetId).id, step: 0, count: 0, done: false, pending: 0 });

// Restore a stored session, or start fresh when it's missing, junk or from
// another day. Unsaved taps from an earlier day are returned as `carry` so
// the caller can still save them (to that day) rather than drop them.
export function restoreTasbihSession(raw, today) {
  let s = null;
  try { s = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { s = null; }
  const ok = s && typeof s === "object" && typeof s.day === "string";
  if (!ok) return { session: newTasbihSession(today), carry: null };
  const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const preset = presetById(s.presetId);
  if (s.day !== today) {
    return { session: newTasbihSession(today, preset.id), carry: n(s.pending) ? { day: s.day, count: n(s.pending) } : null };
  }
  const step = Math.min(preset.steps.length - 1, n(s.step));
  return { session: { day: today, presetId: preset.id, step, count: n(s.count), done: !!s.done, pending: n(s.pending) }, carry: null };
}

// One tap. Advances to the next step when a step's target is reached; after
// the last step the round is `done`, and the next tap starts a new round.
// Returns the new session plus what just happened ("tap" | "step" | "done")
// so the caller can pick the haptic and save at set boundaries.
export function tasbihTap(s) {
  const preset = presetById(s.presetId);
  if (s.done) return { session: { ...s, step: 0, count: 1, done: false, pending: s.pending + 1 }, event: "tap" };
  const target = preset.steps[s.step].target;
  const count = s.count + 1;
  const pending = s.pending + 1;
  if (target && count >= target) {
    if (s.step < preset.steps.length - 1) return { session: { ...s, step: s.step + 1, count: 0, pending }, event: "step" };
    return { session: { ...s, count, done: true, pending }, event: "done" };
  }
  return { session: { ...s, count, pending }, event: "tap" };
}

// Take back the last tap within the current step. Already-saved taps stay
// saved (pending never goes below 0).
export function tasbihUndo(s) {
  if (s.done || s.count <= 0) return s;
  return { ...s, count: s.count - 1, pending: Math.max(0, s.pending - 1) };
}

// Start the round over (or switch preset). Taps already made were real
// dhikr, so `pending` is kept for saving.
export const tasbihReset = (s, presetId = s.presetId) => ({ ...s, presetId: presetById(presetId).id, step: 0, count: 0, done: false });

// Add `n` counted dhikr to a day's muhasaba entry and tick its Dhikr box.
// Same-ref no-op for n <= 0, so an empty save never writes.
export function addDhikrToMuhasaba(muhasaba, day, n, nowIso = new Date().toISOString()) {
  if (!(n > 0)) return muhasaba;
  const e = { ...emptyMuhasabaEntry(), ...(muhasaba?.[day] || {}) };
  return { ...muhasaba, [day]: { ...e, dhikrCount: (Number(e.dhikrCount) || 0) + n, dhikr: true, updatedAt: nowIso } };
}
