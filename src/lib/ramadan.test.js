import { describe, it, expect } from "vitest";
import {
  hijriFor, hijriLabel, ramadanDay, ramadanStatus, isTarawihNight,
  fastPhase, normalizeHijriOffset, nextEidAlFitr,
} from "./ramadan";

// Umm al-Qura 1448: 1 Ramadan = 2027-02-08, 29 Ramadan = 2027-03-08,
// 1 Shawwal (Eid) = 2027-03-09.

describe("hijriFor / hijriLabel", () => {
  it("matches the Umm al-Qura calendar", () => {
    expect(hijriFor("2026-12-13")).toMatchObject({ day: 4, month: 7, year: 1448 });
    expect(hijriLabel("2026-12-13")).toBe("4 Rajab 1448 AH");
  });

  it("shifts by the user's offset (negative = month starts later here)", () => {
    expect(hijriFor("2027-02-08", -1)).toMatchObject({ day: 30, month: 8 });
    expect(hijriFor("2027-02-07", 1)).toMatchObject({ day: 1, month: 9 });
  });

  it("rejects malformed input", () => {
    expect(hijriFor("13/12/2026")).toBeNull();
    expect(hijriFor(undefined)).toBeNull();
    expect(hijriLabel("nope")).toBe("");
  });
});

describe("normalizeHijriOffset", () => {
  it("clamps to ±2 whole days and defaults to 0", () => {
    expect(normalizeHijriOffset(undefined)).toBe(0);
    expect(normalizeHijriOffset("x")).toBe(0);
    expect(normalizeHijriOffset(-1)).toBe(-1);
    expect(normalizeHijriOffset(5)).toBe(2);
    expect(normalizeHijriOffset(-9)).toBe(-2);
    expect(normalizeHijriOffset(0.6)).toBe(1);
  });
});

describe("ramadanDay / ramadanStatus", () => {
  it("is null outside Ramadan", () => {
    expect(ramadanDay("2026-12-13")).toBeNull();
    expect(ramadanStatus("2026-12-13")).toBeNull();
  });

  it("flags the eve, each fasting day, the last ten and Eid", () => {
    expect(ramadanStatus("2027-02-07")).toEqual({ kind: "eve" });
    expect(ramadanStatus("2027-02-08")).toEqual({ kind: "ramadan", day: 1, lastTen: false });
    expect(ramadanStatus("2027-02-28")).toEqual({ kind: "ramadan", day: 21, lastTen: true });
    expect(ramadanStatus("2027-03-08")).toEqual({ kind: "ramadan", day: 29, lastTen: true });
    expect(ramadanStatus("2027-03-09")).toEqual({ kind: "eid" });
    expect(ramadanStatus("2027-03-10")).toBeNull();
  });

  it("moves the whole month with the offset", () => {
    // A community a day behind Umm al-Qura: 8 Feb is still the eve, the 9th is day 1.
    expect(ramadanStatus("2027-02-08", -1)).toEqual({ kind: "eve" });
    expect(ramadanStatus("2027-02-09", -1)).toMatchObject({ kind: "ramadan", day: 1 });
    expect(ramadanStatus("2027-03-09", -1)).toMatchObject({ kind: "ramadan", day: 29 });
  });
});

describe("isTarawihNight", () => {
  it("covers the eve of 1 Ramadan through the eve of the last fast, not Eid night", () => {
    expect(isTarawihNight("2027-02-06")).toBe(false);
    expect(isTarawihNight("2027-02-07")).toBe(true);  // first tarawih
    expect(isTarawihNight("2027-03-07")).toBe(true);  // night before the last fast
    expect(isTarawihNight("2027-03-08")).toBe(false); // Eid night
  });
});

describe("fastPhase", () => {
  const T = { Fajr: "05:12", Sunrise: "07:01", Dhuhr: "12:20", Asr: "14:58", Maghrib: "17:26", Isha: "18:59" };
  const at = (h, m) => new Date(2027, 1, 19, h, m);

  it("counts down to the end of suhoor before Fajr", () => {
    expect(fastPhase(T, at(4, 2))).toEqual({ phase: "suhoor", time: "05:12", mins: 70 });
  });

  it("counts down to iftar between Fajr and Maghrib", () => {
    expect(fastPhase(T, at(5, 12))).toEqual({ phase: "fasting", time: "17:26", mins: 734 });
    expect(fastPhase(T, at(15, 12))).toEqual({ phase: "fasting", time: "17:26", mins: 134 });
  });

  it("points at tomorrow's suhoor after Maghrib", () => {
    expect(fastPhase(T, at(17, 26))).toEqual({ phase: "after", time: "05:12" });
  });

  it("tolerates suffixed times and missing timings", () => {
    expect(fastPhase({ Fajr: "5:12 (GMT)", Maghrib: "17:26 (GMT)" }, at(16, 0))).toEqual({ phase: "fasting", time: "17:26", mins: 86 });
    expect(fastPhase(null, at(12, 0))).toBeNull();
    expect(fastPhase({ Fajr: "05:12" }, at(12, 0))).toBeNull();
  });
});

describe("nextEidAlFitr", () => {
  it("finds the coming 1 Shawwal, honouring the offset", () => {
    expect(nextEidAlFitr("2026-12-14")).toBe("2027-03-09");
    expect(nextEidAlFitr("2027-03-09")).toBe("2027-03-09"); // Eid day itself
    expect(nextEidAlFitr("2026-12-14", -1)).toBe("2027-03-10");
  });
});
