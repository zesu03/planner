import { describe, it, expect } from "vitest";
import { buildReportPayload } from "./reportPayload";

const ctx = (prayerLog = {}, extra = {}) => ({
  goals: [], prayerLog, focusLog: [], muhasaba: {}, qaza: {}, prayerTimes: null, hijriDate: null, ...extra,
});

describe("buildReportPayload — Ramadan", () => {
  // 2027-02-08 is 1 Ramadan 1448 (Umm al-Qura), so 02-19 is day 12.
  it("adds the Ramadan day, the day's fast and fasts so far, and lists Tarawih", () => {
    const log = { Fast: ["2027-02-19", "2027-02-18", "2027-02-01"], Tarawih: ["2027-02-18"] };
    const p = buildReportPayload("2027-02-19", ctx(log));
    // 02-01 is before Ramadan, so it doesn't count.
    expect(p.ramadan).toEqual({ day: 12, lastTen: false, fasted: true, fastsSoFar: 2 });
    expect(p.voluntary.map((v) => v.name)).toEqual(["Tarawih", "Tahajjud"]);
    expect(p.hijriHint).toBe("12 Ramadan 1448 AH");
  });

  it("honours the Hijri offset", () => {
    const p = buildReportPayload("2027-02-19", ctx({}, { hijriOffset: -1 }));
    expect(p.ramadan.day).toBe(11);
    expect(p.hijriHint).toBe("11 Ramadan 1448 AH");
  });

  it("is null outside Ramadan and keeps only the year-round nafl", () => {
    const p = buildReportPayload("2026-12-13", ctx());
    expect(p.ramadan).toBeNull();
    expect(p.voluntary.map((v) => v.name)).toEqual(["Tahajjud"]);
    expect(p.hijriHint).toBe("4 Rajab 1448 AH");
  });
});
