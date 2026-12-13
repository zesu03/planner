// Ramadan mode — pure helpers, no React.
//
// Hijri dates come from the runtime's built-in Umm al-Qura calendar
// (Intl "islamic-umalqura"): offline, deterministic, and available for ANY
// date — which Ramadan logic needs (tomorrow for "Ramadan begins tomorrow",
// the evening before for tarawih, past days for Muhasaba). It matches
// Aladhan's Hijri for ordinary days; month starts can differ from what a
// community actually observes (local moon sighting), so the user's
// `settings.hijriOffset` (−2…+2 days) shifts every lookup: -1 means "here the
// month starts a day LATER than Umm al-Qura".
//
// Ramadan mode is simply Hijri month 9 — nothing to switch on or off; it
// appears on 1 Ramadan and disappears on Eid.
import { addDaysToStr } from "./dates";

export const HIJRI_OFFSET_MIN = -2;
export const HIJRI_OFFSET_MAX = 2;
const RAMADAN = 9;
const SHAWWAL = 10;

export function normalizeHijriOffset(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.min(HIJRI_OFFSET_MAX, Math.max(HIJRI_OFFSET_MIN, n));
}

// Formatters are built lazily and cached. If the runtime lacks the Islamic
// calendar it silently falls back to Gregorian, so check what it resolved to
// and report "unsupported" (null) rather than a wrong Hijri date.
let FMT;
function formatters() {
  if (FMT !== undefined) return FMT;
  try {
    const num = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric" });
    const name = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { timeZone: "UTC", month: "long" });
    FMT = num.resolvedOptions().calendar === "islamic-umalqura" ? { num, name } : null;
  } catch {
    FMT = null;
  }
  return FMT;
}

// Hijri date for a local calendar day ("YYYY-MM-DD"), shifted by the user's
// offset. Returns { day, month, year, monthName } or null when unsupported or
// the input is malformed. Noon UTC keeps the lookup clear of any zone edge.
export function hijriFor(ymd, offset = 0) {
  const f = formatters();
  if (!f || typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const d = new Date(`${addDaysToStr(ymd, normalizeHijriOffset(offset))}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(f.num.formatToParts(d).map((x) => [x.type, x.value]));
  const day = Number(p.day), month = Number(p.month), year = parseInt(p.year, 10);
  if (!day || !month || !year) return null;
  return { day, month, year, monthName: f.name.format(d) };
}

// "4 Rajab 1448 AH" — the app-wide Hijri label. "" when unsupported (the
// caller falls back to Aladhan's string).
export function hijriLabel(ymd, offset = 0) {
  const h = hijriFor(ymd, offset);
  return h ? `${h.day} ${h.monthName} ${h.year} AH` : "";
}

// Day of Ramadan (1…30) for a local calendar day, or null outside Ramadan.
export function ramadanDay(ymd, offset = 0) {
  const h = hijriFor(ymd, offset);
  return h && h.month === RAMADAN ? h.day : null;
}

// What Ramadan mode should show for `ymd`:
//   { kind: "ramadan", day, lastTen }  — a fasting day
//   { kind: "eve" }                    — tomorrow is 1 Ramadan (first tarawih tonight)
//   { kind: "eid" }                    — 1 Shawwal
//   null                               — any other day
export function ramadanStatus(ymd, offset = 0) {
  const day = ramadanDay(ymd, offset);
  if (day) return { kind: "ramadan", day, lastTen: day >= 21 };
  if (ramadanDay(addDaysToStr(ymd, 1), offset) === 1) return { kind: "eve" };
  const h = hijriFor(ymd, offset);
  if (h && h.month === SHAWWAL && h.day === 1) return { kind: "eid" };
  return null;
}

// Is the night that follows `ymd` a tarawih night? Tarawih is prayed after
// Isha on the evening BEFORE each fasting day — so the first is on the eve of
// 1 Ramadan and there is none on the night before Eid. A tarawih mark is
// attributed to that evening's date (like Isha), so this is the gate for it.
export function isTarawihNight(ymd, offset = 0) {
  return ramadanDay(addDaysToStr(ymd, 1), offset) != null;
}

// The next Eid al-Fitr (1 Shawwal) on or after `ymd`, as "YYYY-MM-DD" — the
// "finish by Eid" deadline for a Quran target. Walks forward day by day (at
// most ~a Hijri year, cheap); null if the runtime has no Islamic calendar.
export function nextEidAlFitr(ymd, offset = 0) {
  if (!hijriFor(ymd, offset)) return null;
  for (let i = 0, d = ymd; i < 400; i++, d = addDaysToStr(d, 1)) {
    const h = hijriFor(d, offset);
    if (h && h.month === SHAWWAL && h.day === 1) return d;
  }
  return null;
}

function toMins(s) {
  if (typeof s !== "string") return null;
  const m = s.match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function hhmm(s) {
  const m = typeof s === "string" ? s.match(/(\d{1,2}):(\d{2})/) : null;
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

// Where the day is relative to the fast, from today's Aladhan timings.
// Suhoor ends at Fajr (true dawn); iftar is at Maghrib.
//   { phase: "suhoor",  time: Fajr,    mins }  — before Fajr: suhoor still open
//   { phase: "fasting", time: Maghrib, mins }  — Fajr → Maghrib: counting down to iftar
//   { phase: "after",   time: Fajr }           — after Maghrib: tomorrow's suhoor
//                                                (today's Fajr as the estimate)
// null when timings are missing.
export function fastPhase(prayerTimes, now = new Date()) {
  const fajr = toMins(prayerTimes?.Fajr);
  const maghrib = toMins(prayerTimes?.Maghrib);
  if (fajr == null || maghrib == null) return null;
  const n = now.getHours() * 60 + now.getMinutes();
  if (n < fajr) return { phase: "suhoor", time: hhmm(prayerTimes.Fajr), mins: fajr - n };
  if (n < maghrib) return { phase: "fasting", time: hhmm(prayerTimes.Maghrib), mins: maghrib - n };
  return { phase: "after", time: hhmm(prayerTimes.Fajr) };
}
