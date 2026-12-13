// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// The reward cue touches Web Audio + vibration; stub it so we can assert it.
vi.mock("../lib/feedback", () => ({ rewardPrayerMark: vi.fn() }));
import { rewardPrayerMark } from "../lib/feedback";
import NowCard from "./NowCard";

const TIMES = { Fajr: "05:00", Sunrise: "06:30", Dhuhr: "12:30", Asr: "15:45", Maghrib: "18:20", Isha: "19:50" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 15, 15, 30)); // 15:30 local — Dhuhr window, 15 min left
  rewardPrayerMark.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const base = {
  prayerTimesSet: true,
  prayerTimes: TIMES,
  nextPrayer: { name: "Dhuhr", time: "12:30", due: true },
  prayersTodaySummary: { done: ["Fajr"] },
  focusTodaySummary: { mins: 0, goal: 60 },
  firstTask: { goal: { id: "g1" }, task: { id: "t1", text: "Write chapter" } },
  muhasabaStateValue: "empty",
};

describe("NowCard", () => {
  it("puts a due prayer ahead of the suggested task and marks it in place", () => {
    const onTogglePrayer = vi.fn();
    const onStartTask = vi.fn();
    render(<NowCard {...base} onTogglePrayer={onTogglePrayer} onStartTask={onStartTask} />);
    const cta = screen.getByRole("button", { name: /Mark Dhuhr prayed/ });
    fireEvent.click(cta);
    expect(onTogglePrayer).toHaveBeenCalledWith("Dhuhr");
    expect(onStartTask).not.toHaveBeenCalled();
    expect(rewardPrayerMark).toHaveBeenCalledTimes(1);
  });

  it("still offers Resume first while a focus session runs", () => {
    render(<NowCard {...base} pomRunning pomSeconds={300} runningTaskText="Write chapter" onTogglePrayer={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Resume: Write chapter/ })).toBeTruthy();
  });

  it("shows how long the due prayer's window has left, flagged when nearly gone", () => {
    render(<NowCard {...base} onTogglePrayer={vi.fn()} />);
    expect(screen.getByText(/Ending soon · window ends in 15 min/)).toBeTruthy();
  });

  it("dims prayers whose time hasn't come and ignores taps on them", () => {
    const onTogglePrayer = vi.fn();
    const canMarkPrayer = (p) => ["Fajr", "Dhuhr"].includes(p);
    render(<NowCard {...base} canMarkPrayer={canMarkPrayer} onTogglePrayer={onTogglePrayer} />);
    const isha = screen.getByRole("button", { name: /Isha — not started yet/ });
    expect(isha.disabled).toBe(true);
    fireEvent.click(isha);
    expect(onTogglePrayer).not.toHaveBeenCalled();
  });

  it("reads done-state through prayerDoneToday (post-midnight Isha) and only rewards a NEW mark", () => {
    const onTogglePrayer = vi.fn();
    // Isha counted as done via the effective-day check even though today's
    // summary doesn't list it — the dot must agree with what a tap writes.
    const prayerDoneToday = (p) => p === "Isha";
    render(<NowCard {...base} prayerDoneToday={prayerDoneToday} onTogglePrayer={onTogglePrayer} />);
    fireEvent.click(screen.getByRole("button", { name: /Isha — prayed, tap to unlog/ }));
    expect(onTogglePrayer).toHaveBeenCalledWith("Isha");
    expect(rewardPrayerMark).not.toHaveBeenCalled(); // unmark → no chime
  });
});
