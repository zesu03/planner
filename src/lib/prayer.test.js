import { describe, it, expect } from "vitest";
import { prayerDayFor, NIGHT_CROSSING, isFriday, prayerDisplayName, nextPrayer, prayerTimesMirrorFresh, parsePrayerMarkParam, allFardDone, aladhanYmd, prayerLocKey, prayerWindowRemaining, fmtMinsLeft } from "./prayer";

describe("prayerWindowRemaining — how long a due prayer stays on time", () => {
  const T = { Fajr: "05:00", Sunrise: "06:30", Dhuhr: "12:30", Asr: "15:45", Maghrib: "18:20", Isha: "19:50" };
  const at = (hh, mm) => new Date(2026, 5, 15, hh, mm); // local wall clock

  it("counts down to the window's end inside it", () => {
    expect(prayerWindowRemaining(T, "Fajr", at(6, 10))).toBe(20);   // → Sunrise
    expect(prayerWindowRemaining(T, "Dhuhr", at(12, 30))).toBe(195); // → Asr
    expect(prayerWindowRemaining(T, "Asr", at(18, 5))).toBe(15);     // → Maghrib
    expect(prayerWindowRemaining(T, "Maghrib", at(19, 0))).toBe(50); // → Isha
  });
  it("runs Isha on to the next Fajr, across midnight", () => {
    expect(prayerWindowRemaining(T, "Isha", at(23, 0))).toBe(360); // 23:00 → 05:00
    expect(prayerWindowRemaining(T, "Isha", at(2, 0))).toBe(180);  // 02:00 → 05:00
  });
  it("is null outside the window, for non-fard, or without timings", () => {
    expect(prayerWindowRemaining(T, "Fajr", at(7, 0))).toBeNull();   // after Sunrise
    expect(prayerWindowRemaining(T, "Dhuhr", at(11, 0))).toBeNull(); // not started
    expect(prayerWindowRemaining(T, "Isha", at(12, 0))).toBeNull();
    expect(prayerWindowRemaining(T, "Sunrise", at(6, 40))).toBeNull();
    expect(prayerWindowRemaining(null, "Fajr", at(5, 10))).toBeNull();
  });
  it("formats compactly", () => {
    expect(fmtMinsLeft(12)).toBe("12 min");
    expect(fmtMinsLeft(60)).toBe("1h");
    expect(fmtMinsLeft(125)).toBe("2h 5m");
    expect(fmtMinsLeft(null)).toBe("");
  });
});

const FARD = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];

describe("prayer-time day + location identity", () => {
  it("aladhanYmd converts Aladhan's DD-MM-YYYY and rejects junk", () => {
    expect(aladhanYmd("07-03-2027")).toBe("2027-03-07");
    expect(aladhanYmd("2027-03-07")).toBeNull();
    expect(aladhanYmd(undefined)).toBeNull();
  });
  it("prayerLocKey distinguishes coords from city and ignores city case", () => {
    expect(prayerLocKey({ kind: "coords", lat: 51.5, lng: -0.1 })).toBe("c:51.5,-0.1");
    expect(prayerLocKey({ kind: "city", city: "London", country: "UK" }))
      .toBe(prayerLocKey({ kind: "city", city: "london", country: "uk" }));
    expect(prayerLocKey(null)).toBeNull();
  });
  it("a mirror without the location zone (older client) is rewritten once tz is known", () => {
    const times = { Fajr: "05:00", Dhuhr: "12:19", Asr: "16:46", Maghrib: "18:36", Isha: "19:37" };
    const legacy = { date: "2026-08-06", times };
    expect(prayerTimesMirrorFresh(legacy, "2026-08-06", times)).toBe(true);
    expect(prayerTimesMirrorFresh(legacy, "2026-08-06", times, 1, "Europe/London")).toBe(false);
    expect(prayerTimesMirrorFresh({ ...legacy, tz: "Europe/London" }, "2026-08-06", times, 1, "Europe/London")).toBe(true);
  });
});

describe("allFardDone", () => {
  const full = (day) => ({ Fajr: [day], Dhuhr: [day], Asr: [day], Maghrib: [day], Isha: [day] });
  it("true only when all five fard are logged for the day", () => {
    expect(allFardDone(full("2026-08-31"), "2026-08-31")).toBe(true);
  });
  it("false when any is missing", () => {
    const log = full("2026-08-31");
    delete log.Asr;
    expect(allFardDone(log, "2026-08-31")).toBe(false);
  });
  it("false for a different day, and tolerates an empty/absent log", () => {
    expect(allFardDone(full("2026-08-31"), "2026-08-30")).toBe(false);
    expect(allFardDone({}, "2026-08-31")).toBe(false);
    expect(allFardDone(undefined, "2026-08-31")).toBe(false);
  });
});

describe("parsePrayerMarkParam", () => {
  it("returns the prayer when present and valid", () => {
    expect(parsePrayerMarkParam("?markPrayer=Maghrib", FARD)).toBe("Maghrib");
    expect(parsePrayerMarkParam("markPrayer=Fajr", FARD)).toBe("Fajr");
    expect(parsePrayerMarkParam("?foo=1&markPrayer=Isha&bar=2", FARD)).toBe("Isha");
  });
  it("returns null when absent, invalid, or Sunrise", () => {
    expect(parsePrayerMarkParam("", FARD)).toBeNull();
    expect(parsePrayerMarkParam("?other=1", FARD)).toBeNull();
    expect(parsePrayerMarkParam("?markPrayer=Sunrise", FARD)).toBeNull();
    expect(parsePrayerMarkParam("?markPrayer=Nope", FARD)).toBeNull();
    expect(parsePrayerMarkParam(undefined, FARD)).toBeNull();
  });
});

// 2026-08-07 is a Friday; 08-06 Thu, 08-08 Sat. (TZ pinned to UTC in config.)
describe("isFriday", () => {
  it("true for a Friday", () => {
    expect(isFriday("2026-08-07")).toBe(true);
  });
  it("false for other days / bad input", () => {
    expect(isFriday("2026-08-06")).toBe(false);
    expect(isFriday("2026-08-08")).toBe(false);
    expect(isFriday("")).toBe(false);
    expect(isFriday(null)).toBe(false);
  });
});

describe("prayerDisplayName", () => {
  it("relabels Friday Dhuhr as Jumu'ah", () => {
    expect(prayerDisplayName("Dhuhr", "2026-08-07")).toBe("Jumu'ah");
  });
  it("keeps Dhuhr on non-Fridays", () => {
    expect(prayerDisplayName("Dhuhr", "2026-08-06")).toBe("Dhuhr");
  });
  it("never relabels the other prayers", () => {
    for (const p of ["Fajr", "Asr", "Maghrib", "Isha"]) {
      expect(prayerDisplayName(p, "2026-08-07")).toBe(p);
    }
  });
});

// The "due now" card must resolve Isha's done-state against the SAME day the
// mark lands on (prayerDayFor attributes a pre-Fajr Isha to yesterday).
// Without prevDay-awareness the card stayed "Mark prayed" after marking, and
// each tap re-toggled last night's mark. (TZ pinned to UTC in config, so a
// Date's getHours() reads the UTC wall clock.)
describe("nextPrayer — post-midnight Isha attribution", () => {
  const times = { Fajr: "05:00", Sunrise: "06:30", Dhuhr: "12:00", Asr: "16:00", Maghrib: "19:00", Isha: "20:30" };
  const preFajr = new Date("2026-08-06T00:30:00Z"); // 00:30 local — Isha window still open
  const today = "2026-08-06";
  const prevDay = "2026-08-05";

  it("is due when last night's Isha is unmarked", () => {
    expect(nextPrayer(times, {}, today, preFajr, prevDay)).toMatchObject({ name: "Isha", due: true });
  });

  it("clears once last night's Isha is marked on the attributed (previous) day", () => {
    const np = nextPrayer(times, { Isha: [prevDay] }, today, preFajr, prevDay);
    expect(np.due).toBeFalsy();
    expect(np.name).toBe("Fajr"); // next upcoming today, not the still-due Isha
  });

  it("a mark on today (wrong day) does NOT clear the pre-Fajr due card", () => {
    expect(nextPrayer(times, { Isha: [today] }, today, preFajr, prevDay)).toMatchObject({ name: "Isha", due: true });
  });

  it("evening Isha (before midnight) still attributes to today", () => {
    const evening = new Date("2026-08-06T21:00:00Z"); // 21:00 local — after Isha start
    expect(nextPrayer(times, {}, today, evening, prevDay)).toMatchObject({ name: "Isha", due: true });
    expect(nextPrayer(times, { Isha: [today] }, today, evening, prevDay).due).toBeFalsy();
  });
});

// Guards the reminder-mirror write ping-pong: two open app instances whose
// Aladhan fetches disagree by one minute must NOT keep rewriting each other's
// notifications.prayerTimes on every snapshot (the "Saving… every 1s while
// idle" bug that silently burned Firestore quota).
describe("prayerTimesMirrorFresh — anti-ping-pong tolerance", () => {
  const today = "2026-08-06";
  const times = { Fajr: "05:00", Dhuhr: "12:19", Asr: "16:46", Maghrib: "18:36", Isha: "19:37" };
  const stored = (over = {}) => ({ date: today, times: { ...times, ...over } });

  it("exact match for today is fresh (no write)", () => {
    expect(prayerTimesMirrorFresh(stored(), today, times)).toBe(true);
  });

  it("a 1-minute Isha jitter is treated as fresh — the exact ping-pong case", () => {
    // stored 19:38 vs computed 19:37 → the two-client fight must stop here.
    expect(prayerTimesMirrorFresh(stored({ Isha: "19:38" }), today, times)).toBe(true);
    expect(prayerTimesMirrorFresh(stored({ Isha: "19:36" }), today, times)).toBe(true);
  });

  it("a real shift (city change) exceeds tolerance → not fresh (write)", () => {
    expect(prayerTimesMirrorFresh(stored({ Isha: "19:52" }), today, times)).toBe(false);
    expect(prayerTimesMirrorFresh(stored({ Dhuhr: "12:25" }), today, times)).toBe(false);
  });

  it("a different (stale) date is never fresh → write", () => {
    expect(prayerTimesMirrorFresh({ date: "2026-08-05", times }, today, times)).toBe(false);
  });

  it("missing / malformed stored mirror is never fresh → write", () => {
    expect(prayerTimesMirrorFresh(null, today, times)).toBe(false);
    expect(prayerTimesMirrorFresh({ date: today }, today, times)).toBe(false);
    expect(prayerTimesMirrorFresh(stored({ Isha: undefined }), today, times)).toBe(false);
  });
});

describe("prayerDayFor — night-crossing prayers", () => {
  const T = { Fajr: "05:12", Isha: "18:59" };
  const today = () => "2027-02-19";
  const addDays = (s, n) => (n === -1 && s === "2027-02-19" ? "2027-02-18" : s);
  const at = (h, m) => new Date(2027, 1, 19, h, m);

  it("attributes Isha, Tahajjud and Tarawih marked before Fajr to the previous evening", () => {
    for (const p of NIGHT_CROSSING) expect(prayerDayFor(p, T, today, addDays, at(1, 30))).toBe("2027-02-18");
  });

  it("keeps them on today once Fajr has passed, and never shifts day prayers or a fast", () => {
    expect(prayerDayFor("Tarawih", T, today, addDays, at(21, 0))).toBe("2027-02-19");
    expect(prayerDayFor("Fajr", T, today, addDays, at(1, 30))).toBe("2027-02-19");
    expect(prayerDayFor("Fast", T, today, addDays, at(4, 30))).toBe("2027-02-19");
  });
});
