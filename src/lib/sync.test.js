import { describe, it, expect } from "vitest";
import {
  buildDirtyPayload,
  shouldAcceptField,
  gateOpenForDoc,
  gateOpenForCollection,
  diffMuhasabaDays,
  reconcileMuhasabaSnapshot,
  seedMuhasabaMerge,
  sortFocusByCreatedAt,
  diffFocusIds,
  reconcileFocusSnapshot,
  stampFocusForMigration,
  seedFocusMerge,
  sortGoalsByCreatedAt,
  reconcileGoalsSnapshot,
  stampGoalsForMigration,
  seedGoalsMerge,
  prayerLogDelta,
  savedVersesDelta,
  mapMergeDelta,
  settingsDelta,
  pickClientOwnedNotifications,
  mergeRefreshedToken,
  deriveConnBadge,
  deepEqual,
  notePreGateBases,
  resolvePreGateEdits,
} from "./sync";

// These lock the write-safety invariants that prevent data loss. Each block
// names the invariant it protects.

describe("deepEqual — Firestore-shaped structural equality", () => {
  it("ignores map key order but not array order", () => {
    expect(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(deepEqual({ c: [1, 2] }, { c: [2, 1] })).toBe(false);
  });
  it("treats null/undefined as absent, including undefined-valued keys", () => {
    expect(deepEqual(null, undefined)).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, null)).toBe(false);
  });
});

describe("pre-gate edits — keep only edits made against current server data", () => {
  it("notePreGateBases records the FIRST pre-edit value per key (null when new)", () => {
    const bases = new Map();
    const before = { g1: { v: 1 } };
    notePreGateBases(bases, ["g1", "g2"], (k) => before[k]);
    before.g1 = { v: 2 }; // a later edit must not move the base
    notePreGateBases(bases, ["g1"], (k) => before[k]);
    expect(bases.get("g1")).toEqual({ v: 1 });
    expect(bases.get("g2")).toBeNull();
  });

  it("keeps an edit when the server still matches its base; drops it when a peer changed it", () => {
    const bases = new Map([
      ["same", { title: "A", tasks: [1] }],
      ["peer", { title: "B", tasks: [1] }],
      ["new", null],
      ["gone", { title: "C" }],
    ]);
    const server = new Map([
      ["same", { tasks: [1], title: "A" }],      // unchanged (key order differs)
      ["peer", { title: "B", tasks: [1, 2] }],   // another device added a task
    ]);
    const { keep, drop } = resolvePreGateEdits(bases, server);
    expect(keep.sort()).toEqual(["new", "same"]);
    expect(drop.sort()).toEqual(["gone", "peer"]);
  });
});

describe("buildDirtyPayload — field-scoped writes", () => {
  const values = {
    goals: [{ id: "g" }], prayerLog: { Fajr: ["d"] }, settings: { theme: "dark" },
    qaza: { startDate: "d" }, savedVerses: [{ id: "v" }], notifications: { x: 1 },
  };

  it("includes ONLY the qaza field (the sole remaining whole-object field)", () => {
    expect(buildDirtyPayload({ qaza: true }, values)).toEqual({ qaza: values.qaza });
  });

  it("returns null when nothing is dirty (skip the round-trip)", () => {
    expect(buildDirtyPayload({}, values)).toBeNull();
  });

  it("emits nothing for the sharded / delta fields", () => {
    // goals -> subcollection; prayerLog/savedVerses/settings/notifications -> delta;
    // muhasaba/focusLog -> subcollections. Only qaza survives on this lane.
    const p = buildDirtyPayload(
      { goals: true, prayerLog: true, savedVerses: true, settings: true, notifications: true, muhasaba: true, focusLog: true },
      values
    );
    expect(p).toBeNull();
  });
});

describe("prayerLogDelta — atomic per-prayer array deltas", () => {
  it("marking a day emits arrayUnion for just that prayer", () => {
    const d = prayerLogDelta({ Fajr: ["a"] }, { Fajr: ["a", "b"] });
    expect(d).toEqual({ prayerLog: { Fajr: { __delta: "arrayUnion", vals: ["b"] } } });
  });
  it("unmarking a day emits arrayRemove", () => {
    const d = prayerLogDelta({ Fajr: ["a", "b"] }, { Fajr: ["a"] });
    expect(d).toEqual({ prayerLog: { Fajr: { __delta: "arrayRemove", vals: ["b"] } } });
  });
  it("marking a brand-new prayer key works from empty", () => {
    const d = prayerLogDelta({}, { Isha: ["a"] });
    expect(d).toEqual({ prayerLog: { Isha: { __delta: "arrayUnion", vals: ["a"] } } });
  });
  it("touches ONLY the changed prayer, leaving others out of the write", () => {
    const d = prayerLogDelta({ Fajr: ["a"], Dhuhr: ["a"] }, { Fajr: ["a"], Dhuhr: ["a", "b"] });
    expect(Object.keys(d.prayerLog)).toEqual(["Dhuhr"]);
  });
  it("returns null when nothing changed", () => {
    expect(prayerLogDelta({ Fajr: ["a"] }, { Fajr: ["a"] })).toBeNull();
    expect(prayerLogDelta({}, {})).toBeNull();
  });
});

describe("shouldAcceptField — snapshot-clobber protection", () => {
  it("rejects a server value only when loaded AND the field has a local edit", () => {
    expect(shouldAcceptField(true, true)).toBe(false);   // pending edit → keep local
  });
  it("accepts before load so the server wins on cold start", () => {
    expect(shouldAcceptField(false, true)).toBe(true);
  });
  it("accepts a clean field", () => {
    expect(shouldAcceptField(true, false)).toBe(true);
    expect(shouldAcceptField(true, undefined)).toBe(true);
  });
});

describe("savedVersesDelta", () => {
  it("bookmarking a verse emits arrayUnion of the new entry", () => {
    const a = { id: "1", verseKey: "2:255" };
    const d = savedVersesDelta([], [a]);
    expect(d).toEqual({ savedVerses: { __delta: "arrayUnion", vals: [a] } });
  });
  it("removing a verse emits arrayRemove of the exact prev entry", () => {
    const a = { id: "1" }, b = { id: "2" };
    const d = savedVersesDelta([a, b], [a]);
    expect(d).toEqual({ savedVerses: { __delta: "arrayRemove", vals: [b] } });
  });
  it("returns null when unchanged (dedupe no-op relies on this)", () => {
    const a = { id: "1" };
    expect(savedVersesDelta([a], [a])).toBeNull();
  });
});

describe("mapMergeDelta / settingsDelta — per-subfield nested merge", () => {
  it("a cleared jamā'ah time (set to null) is written; a deleted key would not be", () => {
    const prev = { jamaahTimes: { Fajr: "05:30", Isha: "20:00" } };
    expect(settingsDelta(prev, { jamaahTimes: { Fajr: null, Isha: "20:00" } }))
      .toEqual({ settings: { jamaahTimes: { Fajr: { __delta: "set", value: null } } } });
    expect(settingsDelta(prev, { jamaahTimes: { Isha: "20:00" } })).toBeNull();
  });
  it("emits only the changed scalar leaf", () => {
    const d = settingsDelta({ theme: "dark", dailyFocusGoalMins: 60 }, { theme: "light", dailyFocusGoalMins: 60 });
    expect(d).toEqual({ settings: { theme: { __delta: "set", value: "light" } } });
  });
  it("recurses into nested objects, emitting only the changed sub-key", () => {
    const d = settingsDelta(
      { pomDurations: { defaultFocus: 25, defaultBreak: 5 } },
      { pomDurations: { defaultFocus: 30, defaultBreak: 5 } }
    );
    expect(d).toEqual({ settings: { pomDurations: { defaultFocus: { __delta: "set", value: 30 } } } });
  });
  it("writes an explicit null (clears lat/lng) rather than deleting", () => {
    const d = settingsDelta({ prayerLat: 12.9 }, { prayerLat: null });
    expect(d).toEqual({ settings: { prayerLat: { __delta: "set", value: null } } });
  });
  it("returns null when nothing changed", () => {
    expect(settingsDelta({ theme: "dark" }, { theme: "dark" })).toBeNull();
  });
  it("array keys diff to arrayUnion/arrayRemove", () => {
    expect(mapMergeDelta({ toks: ["a"] }, { toks: ["a", "b"] }, { arrayKeys: ["toks"] }))
      .toEqual({ toks: { __delta: "arrayUnion", vals: ["b"] } });
  });
});

describe("pickClientOwnedNotifications — never touches server-owned keys", () => {
  it("keeps prayer/timezone/prayerTimes, drops fcmTokens and lastSentAt", () => {
    const out = pickClientOwnedNotifications({
      prayer: { enabled: true }, timezone: "Asia/Kolkata", prayerTimes: { date: "x" },
      fcmTokens: ["a"], lastSentAt: { "2026-08-26_Fajr": "iso" },
    });
    expect(out).toEqual({ prayer: { enabled: true }, timezone: "Asia/Kolkata", prayerTimes: { date: "x" } });
    expect(out).not.toHaveProperty("fcmTokens");
    expect(out).not.toHaveProperty("lastSentAt");
  });
  it("returns null when only server-owned keys are present", () => {
    expect(pickClientOwnedNotifications({ fcmTokens: ["a"], lastSentAt: {} })).toBeNull();
    expect(pickClientOwnedNotifications(null)).toBeNull();
  });
});

describe("mergeRefreshedToken — refresh timezone even when the token is unchanged", () => {
  it("returns the SAME ref when token is registered and timezone is unchanged (no write)", () => {
    const prev = { fcmTokens: ["t1"], timezone: "Asia/Kolkata", prayer: { enabled: true } };
    expect(mergeRefreshedToken(prev, { token: "t1", timezone: "Asia/Kolkata" })).toBe(prev);
  });

  it("updates timezone when it drifted, without touching the token list (the travel bug)", () => {
    const prev = { fcmTokens: ["t1"], timezone: "Asia/Kolkata" };
    const next = mergeRefreshedToken(prev, { token: "t1", timezone: "Europe/London" });
    expect(next).not.toBe(prev);
    expect(next.timezone).toBe("Europe/London");
    expect(next.fcmTokens).toEqual(["t1"]); // unchanged — server owns pruning
  });

  it("adds a new token via a fresh array and sets timezone", () => {
    const prev = { fcmTokens: ["t1"], timezone: "Asia/Kolkata" };
    const next = mergeRefreshedToken(prev, { token: "t2", timezone: "Europe/London" });
    expect(next.fcmTokens).toEqual(["t1", "t2"]);
    expect(next.timezone).toBe("Europe/London");
  });

  it("no-ops without a token, and seeds cleanly from empty state", () => {
    const prev = { timezone: "UTC" };
    expect(mergeRefreshedToken(prev, { token: null, timezone: "X" })).toBe(prev);
    const seeded = mergeRefreshedToken(null, { token: "t1", timezone: "UTC" });
    expect(seeded.fcmTokens).toEqual(["t1"]);
    expect(seeded.timezone).toBe("UTC");
  });
});

describe("deriveConnBadge — surfaces the un-synced state (no silent loss)", () => {
  const base = { loading: false, loaded: true, online: true, serverTimedOut: false, syncState: "synced" };
  it("healthy steady state is quiet (null)", () => {
    expect(deriveConnBadge(base)).toBeNull();
  });
  it("a rejected write outranks everything", () => {
    expect(deriveConnBadge({ ...base, loaded: false, online: false, syncState: "error" }).kind).toBe("error");
  });
  it("offline shows the offline badge (queue will replay)", () => {
    expect(deriveConnBadge({ ...base, online: false }).kind).toBe("offline");
  });
  it("rendered-from-cache but server unreachable (watchdog fired) → not-synced", () => {
    expect(deriveConnBadge({ ...base, loaded: false, serverTimedOut: true }).kind).toBe("not-synced");
  });
  it("does NOT warn during the grace window before the watchdog fires", () => {
    expect(deriveConnBadge({ ...base, loaded: false, serverTimedOut: false })).toBeNull();
  });
  it("a normal in-flight write shows saving", () => {
    expect(deriveConnBadge({ ...base, syncState: "saving" }).kind).toBe("saving");
  });
  it("offline outranks a stuck in-flight write", () => {
    expect(deriveConnBadge({ ...base, online: false, syncState: "saving" }).kind).toBe("offline");
  });
});

describe("load gates", () => {
  it("doc gate opens ONLY on a server snapshot, never on a cached one", () => {
    expect(gateOpenForDoc(false)).toBe(true);   // server snapshot → open
    expect(gateOpenForDoc(true)).toBe(false);   // cached snapshot (hit OR miss) → stay closed
  });
  it("collection gate opens ONLY on a server snapshot, never on a cached one", () => {
    expect(gateOpenForCollection(false)).toBe(true);   // server → open
    expect(gateOpenForCollection(true)).toBe(false);   // cached → stay closed
  });
});

describe("diffMuhasabaDays", () => {
  it("detects added, modified (by reference), and removed days", () => {
    const a = { id: 1 }, b = { id: 2 };
    const prev = { "2026-01-01": a, "2026-01-02": b };
    const next = { "2026-01-01": a, "2026-01-02": { id: 3 }, "2026-01-03": { id: 4 } };
    const changed = diffMuhasabaDays(prev, next).sort();
    expect(changed).toEqual(["2026-01-02", "2026-01-03"]);
  });
  it("flags a removed day", () => {
    expect(diffMuhasabaDays({ x: {} }, {})).toEqual(["x"]);
  });
  it("no change when references are identical", () => {
    const a = {};
    expect(diffMuhasabaDays({ d: a }, { d: a })).toEqual([]);
  });
});

describe("reconcileMuhasabaSnapshot — merge, keep pending, never vanish", () => {
  it("merges server days over current", () => {
    const merged = reconcileMuhasabaSnapshot({ a: 1 }, { b: 2 }, new Set(), true);
    expect(merged).toEqual({ a: 1, b: 2 });
  });
  it("keeps a day with an unflushed local edit once loaded", () => {
    const merged = reconcileMuhasabaSnapshot(
      { d: "local" }, { d: "server" }, new Set(["d"]), true
    );
    expect(merged.d).toBe("local");
  });
  it("accepts the server value for a pending day before load", () => {
    const merged = reconcileMuhasabaSnapshot(
      { d: "local" }, { d: "server" }, new Set(["d"]), false
    );
    expect(merged.d).toBe("server");
  });
  it("never removes a day absent from the snapshot", () => {
    const merged = reconcileMuhasabaSnapshot({ keep: 1 }, {}, new Set(), true);
    expect(merged).toEqual({ keep: 1 });
  });
});

describe("seedMuhasabaMerge — migration seeding", () => {
  it("subcollection (current) wins over inline on collision", () => {
    expect(seedMuhasabaMerge({ a: "inline", b: "inline" }, { a: "sub" })).toEqual({
      a: "sub", b: "inline",
    });
  });
});

describe("sortFocusByCreatedAt", () => {
  it("orders newest-first and does not mutate the input", () => {
    const input = [{ id: "a", createdAt: 1 }, { id: "b", createdAt: 3 }, { id: "c", createdAt: 2 }];
    const out = sortFocusByCreatedAt(input);
    expect(out.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(input.map((e) => e.id)).toEqual(["a", "b", "c"]); // untouched
  });
  it("entries missing createdAt sort last", () => {
    const out = sortFocusByCreatedAt([{ id: "x" }, { id: "y", createdAt: 5 }]);
    expect(out.map((e) => e.id)).toEqual(["y", "x"]);
  });
});

describe("diffFocusIds", () => {
  it("detects added, changed (by reference), removed", () => {
    const keep = { id: "keep" }, mod = { id: "mod" };
    const prev = [keep, mod];
    const next = [keep, { id: "mod" }, { id: "new" }];
    expect(diffFocusIds(prev, next).sort()).toEqual(["mod", "new"]);
  });
  it("flags a removed entry", () => {
    expect(diffFocusIds([{ id: "gone" }], [])).toEqual(["gone"]);
  });
});

describe("reconcileFocusSnapshot — rebuild + pending overlay", () => {
  const s = (id, createdAt) => ({ id, createdAt });

  it("rebuilds from the snapshot so server deletes propagate", () => {
    const current = [s("a", 2), s("b", 1)];
    const server = [s("a", 2)]; // b deleted on the server
    const out = reconcileFocusSnapshot(current, server, new Set(), true);
    expect(out.map((e) => e.id)).toEqual(["a"]);
  });

  it("keeps a pending locally-added entry the snapshot doesn't have yet", () => {
    const current = [s("local", 5)];
    const server = [];
    const out = reconcileFocusSnapshot(current, server, new Set(["local"]), true);
    expect(out.map((e) => e.id)).toEqual(["local"]);
  });

  it("honours a pending local delete over a still-present server doc", () => {
    const current = []; // user deleted it locally
    const server = [s("del", 1)];
    const out = reconcileFocusSnapshot(current, server, new Set(["del"]), true);
    expect(out).toEqual([]);
  });

  it("before load, the server wins even for pending ids", () => {
    const current = [s("local", 9)];
    const out = reconcileFocusSnapshot(current, [], new Set(["local"]), false);
    expect(out).toEqual([]);
  });

  it("returns newest-first", () => {
    const out = reconcileFocusSnapshot([], [s("a", 1), s("b", 3), s("c", 2)], new Set(), true);
    expect(out.map((e) => e.id)).toEqual(["b", "c", "a"]);
  });
});

describe("stampFocusForMigration — preserve order via synthetic createdAt", () => {
  it("assigns descending stamps so index-0 (newest) sorts first", () => {
    const inline = [{ id: "newest" }, { id: "mid" }, { id: "oldest" }];
    const stamped = stampFocusForMigration(inline, 1000);
    expect(stamped.map((e) => e.createdAt)).toEqual([1000, 999, 998]);
    expect(sortFocusByCreatedAt(stamped).map((e) => e.id)).toEqual(["newest", "mid", "oldest"]);
  });
  it("keeps an existing createdAt", () => {
    const stamped = stampFocusForMigration([{ id: "x", createdAt: 42 }], 1000);
    expect(stamped[0].createdAt).toBe(42);
  });
  it("synthesizes an id for an entry missing one", () => {
    const stamped = stampFocusForMigration([{ day: "2026-01-01", at: "10:00" }], 1000);
    expect(stamped[0].id).toBeTruthy();
  });
  it("synthesized id is stable across calls (retry-safe, base-independent)", () => {
    const inline = [{ day: "2026-01-01", at: "10:00" }, { day: "2026-01-02", at: "11:00" }];
    const a = stampFocusForMigration(inline, 1000).map((e) => e.id);
    const b = stampFocusForMigration(inline, 999999).map((e) => e.id);
    expect(a).toEqual(b);
  });
  it("keeps an existing id", () => {
    const stamped = stampFocusForMigration([{ id: "real", day: "2026-01-01" }], 1000);
    expect(stamped[0].id).toBe("real");
  });
});

describe("seedFocusMerge — migration seeding", () => {
  it("current (subcollection) entries win over inline on id collision", () => {
    const current = [{ id: "dup", createdAt: 100, src: "sub" }];
    const stamped = [{ id: "dup", createdAt: 1, src: "inline" }, { id: "only", createdAt: 2 }];
    const out = seedFocusMerge(current, stamped);
    const dup = out.find((e) => e.id === "dup");
    expect(dup.src).toBe("sub");
    expect(out.map((e) => e.id).sort()).toEqual(["dup", "only"]);
  });
});

describe("goals shard reducers", () => {
  const g = (id, createdAt) => ({ id, createdAt });

  it("sortGoalsByCreatedAt is oldest-first and non-mutating", () => {
    const input = [g("b", 3), g("a", 1), g("c", 2)];
    expect(sortGoalsByCreatedAt(input).map((e) => e.id)).toEqual(["a", "c", "b"]);
    expect(input.map((e) => e.id)).toEqual(["b", "a", "c"]); // untouched
  });

  it("reconcileGoalsSnapshot rebuilds from snapshot so deletes propagate", () => {
    const out = reconcileGoalsSnapshot([g("a", 1), g("b", 2)], [g("a", 1)], new Set(), true);
    expect(out.map((e) => e.id)).toEqual(["a"]); // b deleted server-side
  });

  it("reconcileGoalsSnapshot keeps a pending local add and honours a pending local delete", () => {
    // pending add: local has it, snapshot doesn't yet
    const add = reconcileGoalsSnapshot([g("new", 5)], [], new Set(["new"]), true);
    expect(add.map((e) => e.id)).toEqual(["new"]);
    // pending delete: local removed it, snapshot still has it
    const del = reconcileGoalsSnapshot([], [g("del", 1)], new Set(["del"]), true);
    expect(del).toEqual([]);
  });

  it("stampGoalsForMigration preserves array order (ascending) and adds createdAt", () => {
    const inline = [{ id: "first" }, { id: "second" }, { id: "third" }];
    const stamped = stampGoalsForMigration(inline, 1000);
    expect(stamped.map((e) => e.createdAt)).toEqual([1000, 1001, 1002]);
    expect(sortGoalsByCreatedAt(stamped).map((e) => e.id)).toEqual(["first", "second", "third"]);
  });

  it("stampGoalsForMigration keeps existing id/createdAt and synth-ids are deterministic", () => {
    expect(stampGoalsForMigration([{ id: "real", createdAt: 42 }], 1000)[0]).toEqual({ id: "real", createdAt: 42 });
    const a = stampGoalsForMigration([{ title: "x" }], 1000).map((e) => e.id);
    const b = stampGoalsForMigration([{ title: "x" }], 999999).map((e) => e.id);
    expect(a).toEqual(b); // base-independent id
  });

  it("seedGoalsMerge: subcollection wins on id collision, ascending order", () => {
    const current = [{ id: "dup", createdAt: 100, src: "sub" }];
    const stamped = [{ id: "dup", createdAt: 1, src: "inline" }, { id: "only", createdAt: 50 }];
    const out = seedGoalsMerge(current, stamped);
    expect(out.find((e) => e.id === "dup").src).toBe("sub");
    expect(out.map((e) => e.id)).toEqual(["only", "dup"]); // 50 < 100
  });
});
