import { describe, it, expect } from "vitest";
import {
  newTasbihSession, restoreTasbihSession, tasbihTap, tasbihUndo, tasbihReset, addDhikrToMuhasaba, presetById,
} from "./tasbih";

const DAY = "2026-12-14";
const tapN = (s, n) => { let r = { session: s, event: null }; for (let i = 0; i < n; i++) r = tasbihTap(r.session); return r; };

describe("tasbihTap", () => {
  it("runs the after-prayer sequence 33 / 33 / 34, then starts a new round", () => {
    let r = tapN(newTasbihSession(DAY), 32);
    expect(r.session).toMatchObject({ step: 0, count: 32 });
    r = tasbihTap(r.session);
    expect(r.event).toBe("step");
    expect(r.session).toMatchObject({ step: 1, count: 0, pending: 33 });
    r = tapN(r.session, 33);
    expect(r.event).toBe("step");
    expect(r.session.step).toBe(2);
    r = tapN(r.session, 34);
    expect(r.event).toBe("done");
    expect(r.session).toMatchObject({ step: 2, count: 34, done: true, pending: 100 });
    r = tasbihTap(r.session);
    expect(r.session).toMatchObject({ step: 0, count: 1, done: false, pending: 101 });
  });

  it("free count never completes", () => {
    const r = tapN(newTasbihSession(DAY, "free"), 500);
    expect(r.event).toBe("tap");
    expect(r.session.count).toBe(500);
  });
});

describe("undo / reset", () => {
  it("undo takes back one tap in the current step but never below zero", () => {
    const s = tapN(newTasbihSession(DAY), 5).session;
    expect(tasbihUndo(s)).toMatchObject({ count: 4, pending: 4 });
    expect(tasbihUndo(newTasbihSession(DAY))).toMatchObject({ count: 0, pending: 0 });
    // Already-saved taps stay saved.
    expect(tasbihUndo({ ...s, pending: 0 })).toMatchObject({ count: 4, pending: 0 });
  });
  it("reset restarts the round and keeps unsaved taps for saving", () => {
    const s = tapN(newTasbihSession(DAY), 40).session;
    expect(tasbihReset(s)).toMatchObject({ step: 0, count: 0, done: false, pending: 40 });
    expect(tasbihReset(s, "istighfar")).toMatchObject({ presetId: "istighfar", step: 0, count: 0, pending: 40 });
  });
});

describe("restoreTasbihSession", () => {
  it("restores today's session and ignores junk", () => {
    const s = tapN(newTasbihSession(DAY, "istighfar"), 12).session;
    expect(restoreTasbihSession(JSON.stringify(s), DAY)).toEqual({ session: s, carry: null });
    expect(restoreTasbihSession("{oops", DAY).session).toEqual(newTasbihSession(DAY));
    expect(restoreTasbihSession(null, DAY).session).toEqual(newTasbihSession(DAY));
  });
  it("a new day starts fresh but hands back yesterday's unsaved taps", () => {
    const s = tapN(newTasbihSession("2026-12-13", "salawat"), 7).session;
    expect(restoreTasbihSession(s, DAY)).toEqual({
      session: newTasbihSession(DAY, "salawat"),
      carry: { day: "2026-12-13", count: 7 },
    });
  });
  it("clamps a stored step to the preset's steps", () => {
    expect(restoreTasbihSession({ day: DAY, presetId: "istighfar", step: 5, count: 3 }, DAY).session.step).toBe(0);
    expect(presetById("nope").id).toBe("after-salah");
  });
});

describe("addDhikrToMuhasaba", () => {
  it("adds to the day's running total and ticks the Dhikr box", () => {
    const m1 = addDhikrToMuhasaba({}, DAY, 33, "t1");
    expect(m1[DAY]).toMatchObject({ dhikrCount: 33, dhikr: true, updatedAt: "t1" });
    const m2 = addDhikrToMuhasaba(m1, DAY, 67, "t2");
    expect(m2[DAY].dhikrCount).toBe(100);
  });
  it("is a same-ref no-op when there is nothing to save", () => {
    const m = { [DAY]: { dhikrCount: 3 } };
    expect(addDhikrToMuhasaba(m, DAY, 0)).toBe(m);
  });
});
