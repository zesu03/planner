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

describe("NowCard — Ramadan mode", () => {
  const ram = { kind: "ramadan", day: 12, lastTen: false };

  it("replaces the location line with the iftar countdown and adds a Fast dot", () => {
    const onToggleFast = vi.fn();
    render(<NowCard {...base} prayerCity="London" ramadan={ram} onToggleFast={onToggleFast} onTogglePrayer={vi.fn()} />);
    // 15:30 → Maghrib 18:20 is 2h 50m away.
    expect(screen.getByText("Ramadan 12 · iftar 18:20 · in 2h 50m")).toBeTruthy();
    expect(screen.queryByText("London")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Fast — tap to log/ }));
    expect(onToggleFast).toHaveBeenCalledTimes(1);
    expect(rewardPrayerMark).toHaveBeenCalledTimes(1);
  });

  it("doesn't repeat the countdown when the headline already counts down to Maghrib", () => {
    render(<NowCard {...base} nextPrayer={{ name: "Maghrib", time: "18:20" }} ramadan={ram} onToggleFast={vi.fn()} />);
    expect(screen.getByText("Ramadan 12 · iftar 18:20")).toBeTruthy();
  });

  it("unlogging the fast doesn't chime", () => {
    const onToggleFast = vi.fn();
    render(<NowCard {...base} ramadan={ram} fastDone onToggleFast={onToggleFast} />);
    fireEvent.click(screen.getByRole("button", { name: /Fast — logged, tap to unlog/ }));
    expect(onToggleFast).toHaveBeenCalledTimes(1);
    expect(rewardPrayerMark).not.toHaveBeenCalled();
  });

  it("before Fajr it counts down to the end of suhoor", () => {
    vi.setSystemTime(new Date(2026, 5, 15, 4, 10));
    render(<NowCard {...base} ramadan={ram} onToggleFast={vi.fn()} />);
    expect(screen.getByText("Ramadan 12 · suhoor ends 05:00 · in 50 min")).toBeTruthy();
  });

  it("on the eve and on Eid shows a line but no Fast dot", () => {
    const { unmount } = render(<NowCard {...base} ramadan={{ kind: "eve" }} onToggleFast={vi.fn()} />);
    expect(screen.getByText("Ramadan begins tomorrow · first tarawih tonight")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Fast/ })).toBeNull();
    unmount();
    render(<NowCard {...base} ramadan={{ kind: "eid" }} onToggleFast={vi.fn()} />);
    expect(screen.getByText("Eid Mubarak")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Fast/ })).toBeNull();
  });

  it("outside Ramadan keeps the location line and five dots", () => {
    render(<NowCard {...base} prayerCity="London" onToggleFast={vi.fn()} />);
    expect(screen.getByText("London")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Fast/ })).toBeNull();
  });
});
