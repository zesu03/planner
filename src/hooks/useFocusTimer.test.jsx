// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

vi.mock("../lib/audio", () => ({ getAudioCtx: () => null, playTimerSound: () => {} }));
vi.mock("../lib/feedback", () => ({ haptic: () => {} }));

import { useFocusTimer } from "./useFocusTimer";
import { DEFAULT_DURATIONS } from "../lib/constants";

const FOCUS = DEFAULT_DURATIONS.defaultFocus; // dial length for a task with no ETA

const goals = [
  { id: "g1", tasks: [{ id: "a", text: "A" }, { id: "b", text: "B" }] },
];

function setup() {
  const log = [];
  const applyFocusLogUpdate = vi.fn((fn) => { log.splice(0, log.length, ...fn(log)); });
  const hook = renderHook(() => useFocusTimer({
    goals, focusLog: [], applyFocusLogUpdate,
    settingsFromDb: null, userSettings: {}, updateSettings: () => {},
  }));
  return { ...hook, log };
}

const minutes = (n) => act(() => { vi.advanceTimersByTime(n * 60_000); });

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("useFocusTimer — never silently drops focus time", () => {
  it("credits the minutes already spent when switching to another task", () => {
    const { result, log } = setup();
    act(() => result.current.startTaskTimer("g1", "a"));
    minutes(5);
    act(() => result.current.startTaskTimer("g1", "b"));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ taskId: "a", goalId: "g1", mins: 5 });
    expect(result.current.pomTaskId).toBe("b");
  });

  it("resumes (not restarts) a paused session when Start is tapped on the same task", () => {
    const { result, log } = setup();
    act(() => result.current.startTaskTimer("g1", "a"));
    minutes(3);
    act(() => result.current.stopTimer());
    act(() => result.current.startTaskTimer("g1", "a"));
    expect(result.current.pomRunning).toBe(true);
    minutes(1);
    expect(result.current.pomSeconds).toBe((FOCUS - 4) * 60); // 3 min banked + 1 min resumed
    expect(log).toHaveLength(0);
  });

  it("restores a running session after a reload", () => {
    const first = setup();
    act(() => first.result.current.startTaskTimer("g1", "a"));
    minutes(2);
    first.unmount();
    const second = setup();
    expect(second.result.current.pomRunning).toBe(true);
    expect(second.result.current.pomTaskId).toBe("a");
    expect(second.result.current.pomSeconds).toBe((FOCUS - 2) * 60);
  });

  it("stamps a session that ended while backgrounded at its real end time", () => {
    const { result, log } = setup();
    const start = Date.now();
    act(() => result.current.startTaskTimer("g1", "a"));
    act(() => { vi.setSystemTime(start + (FOCUS + 15) * 60_000); }); // 15 min past target, no ticks ran
    minutes(0.02);
    expect(log[0].createdAt).toBe(start + FOCUS * 60_000);
    expect(localStorage.getItem("aakhirah_focus_v1")).toBeNull();
  });
});
