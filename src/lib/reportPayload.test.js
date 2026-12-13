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

describe("buildReportPayload — Quran", () => {
  const goal = { mode: "khatm", totalPages: 604, startPage: 1, startDate: "2027-02-01", deadline: "2027-03-09", perDay: 5 };
  it("carries the day's pages and the khatm standing", () => {
    const muhasaba = { "2027-02-01": { quranRead: 20 }, "2027-02-02": { quranRead: 10, quranPages: "Al-Baqarah" } };
    const p = buildReportPayload("2027-02-02", ctx({}, { muhasaba, quranGoal: goal }));
    expect(p.quran).toMatchObject({ pagesToday: 10, target: { mode: "khatm", position: 30, totalPages: 604, deadline: "2027-03-09", complete: false } });
    expect(p.muhasaba).toMatchObject({ quranRead: 10, quranPages: "Al-Baqarah" });
  });
  it("is null when nothing is tracked", () => {
    expect(buildReportPayload("2027-02-02", ctx()).quran).toBeNull();
  });
});
