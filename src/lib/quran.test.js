import { describe, it, expect } from "vitest";
import {
  normalizeQuranGoal, quranProgress, quranSummary, nextQuranGoal, freshKhatm, quranReadOn, daysBetween,
} from "./quran";

const TODAY = "2027-02-05";
const log = (m) => Object.fromEntries(Object.entries(m).map(([d, n]) => [d, { quranRead: n }]));

describe("normalizeQuranGoal", () => {
  it("is null without a valid start date", () => {
    expect(normalizeQuranGoal(null)).toBeNull();
    expect(normalizeQuranGoal({ mode: "khatm" })).toBeNull();
  });
  it("clamps numbers and drops a deadline in daily mode", () => {
    expect(normalizeQuranGoal({ startDate: TODAY, totalPages: "abc", startPage: 9999 }))
      .toEqual({ mode: "khatm", totalPages: 604, startPage: 604, startDate: TODAY, deadline: null, perDay: 5 });
    expect(normalizeQuranGoal({ mode: "daily", startDate: TODAY, deadline: "2027-03-01", perDay: 0 }).deadline).toBeNull();
    expect(normalizeQuranGoal({ mode: "daily", startDate: TODAY, perDay: 0 }).perDay).toBe(1);
  });
});

describe("quranProgress — khatm", () => {
  const goal = { mode: "khatm", totalPages: 604, startPage: 101, startDate: "2027-02-01", deadline: "2027-02-10" };
  const muhasaba = log({ "2027-01-31": 50, "2027-02-01": 10, "2027-02-03": 20, [TODAY]: 4 });

  it("counts pages from the start date onward, on top of the start page", () => {
    const p = quranProgress(goal, muhasaba, TODAY);
    expect(p.read).toBe(34);       // 01-31 is before the target
    expect(p.position).toBe(134);  // pages 1–100 were already behind
    expect(p.remaining).toBe(470);
    expect(p.pct).toBe(22);
    expect(p.daysLeft).toBe(6);    // 5th–10th inclusive
  });

  it("fixes today's quota for the whole day, so logging fills it rather than shrinking it", () => {
    const morning = quranProgress(goal, log({ "2027-02-01": 10, "2027-02-03": 20 }), TODAY);
    const evening = quranProgress(goal, log({ "2027-02-01": 10, "2027-02-03": 20, [TODAY]: 80 }), TODAY);
    expect(morning.dailyTarget).toBe(79); // ceil(474 / 6)
    expect(evening.dailyTarget).toBe(79);
    expect(morning.metToday).toBe(false);
    expect(evening.metToday).toBe(true);
  });

  it("projects a finish date from the recent pace and says whether it's on track", () => {
    const p = quranProgress(goal, muhasaba, TODAY);
    expect(p.avg).toBeCloseTo(34 / 5); // only the 5 days since the target began
    expect(p.finishEta).toBe("2027-04-16");
    expect(p.onTrack).toBe(false);
    expect(quranSummary(p)).toBe("134/604 · 79/day");
  });

  it("marks completion and overdue targets", () => {
    const done = quranProgress({ ...goal, startPage: 600 }, muhasaba, TODAY);
    expect(done.complete).toBe(true);
    expect(done.position).toBe(604);
    expect(done.dailyTarget).toBe(0);
    expect(quranSummary(done)).toBe("Khatm complete ✓");

    const late = quranProgress({ ...goal, deadline: "2027-02-04" }, muhasaba, TODAY);
    expect(late.overdue).toBe(true);
    expect(late.dailyTarget).toBeNull();
    expect(quranSummary(late)).toBe("134/604 · past deadline");
  });

  it("without a deadline just reports the position", () => {
    expect(quranSummary(quranProgress({ ...goal, deadline: null }, muhasaba, TODAY))).toBe("134/604 pages");
  });
});

describe("quranProgress — daily and no target", () => {
  it("compares today's pages with the daily amount", () => {
    const p = quranProgress({ mode: "daily", perDay: 5, startDate: "2027-01-01" }, log({ [TODAY]: 6 }), TODAY);
    expect(p.dailyTarget).toBe(5);
    expect(p.metToday).toBe(true);
    expect(quranSummary(p)).toBe("6/5 today");
  });
  it("still reports today's pages and the last 7 days with no target", () => {
    const p = quranProgress(null, log({ [TODAY]: 3, "2027-02-02": 4 }), TODAY);
    expect(p.goal).toBeNull();
    expect(p.todayRead).toBe(3);
    expect(p.last7.map((x) => x.pages)).toEqual([0, 0, 0, 4, 0, 0, 3]);
    expect(quranSummary(p)).toBe("Set a target");
  });
});

describe("editing the target", () => {
  const prev = { mode: "khatm", totalPages: 604, startPage: 1, startDate: "2027-01-20", deadline: "2027-03-09", perDay: 5 };

  it("keeps counting history when only the deadline changes", () => {
    expect(nextQuranGoal(prev, { deadline: "2027-04-01" }, TODAY))
      .toEqual({ ...prev, deadline: "2027-04-01" });
  });
  it("restarts the count from today when where you are changes", () => {
    expect(nextQuranGoal(prev, { startPage: 212 }, TODAY).startDate).toBe(TODAY);
    expect(nextQuranGoal(prev, { mode: "daily" }, TODAY).startDate).toBe(TODAY);
    expect(nextQuranGoal(null, { mode: "khatm", deadline: "2027-03-09" }, TODAY))
      .toEqual({ mode: "khatm", totalPages: 604, startPage: 1, startDate: TODAY, deadline: "2027-03-09", perDay: 5 });
  });
  it("a fresh khatm starts tomorrow if today's pages finished the last one", () => {
    expect(freshKhatm(prev, log({ [TODAY]: 3 }), TODAY).startDate).toBe("2027-02-06");
    expect(freshKhatm(prev, {}, TODAY)).toMatchObject({ startPage: 1, startDate: TODAY, deadline: null });
  });
});

describe("small helpers", () => {
  it("reads junk page counts as 0 and measures day gaps", () => {
    expect(quranReadOn({ [TODAY]: { quranRead: "x" } }, TODAY)).toBe(0);
    expect(quranReadOn({ [TODAY]: { quranRead: -4 } }, TODAY)).toBe(0);
    expect(daysBetween("2027-02-27", "2027-03-02")).toBe(3);
  });
});
