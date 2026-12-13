// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePrayer } from "./usePrayer";

// Aladhan stand-in: times depend on the requested day so a refresh is visible.
// TZ is pinned to UTC for the suite, and the "location" reports UTC too.
function aladhanFor(tsSec) {
  const d = new Date(tsSec * 1000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return {
    code: 200,
    data: {
      timings: { Fajr: `05:${dd}`, Sunrise: "06:30", Dhuhr: "12:10", Asr: "15:40", Maghrib: "18:05", Isha: "19:30" },
      meta: { timezone: "UTC" },
      date: { gregorian: { date: `${dd}-${mm}-${d.getUTCFullYear()}` }, hijri: { day: "1", month: { en: "Rajab" }, year: "1448" } },
    },
  };
}

const settings = { prayerCity: "London", prayerCountry: "UK" };
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function setup(extra = {}) {
  const updateNotifications = vi.fn();
  const hook = renderHook(() => usePrayer({
    settingsFromDb: settings, userSettings: settings, updateSettings: () => {},
    notifications: { prayer: { enabled: true } }, updateNotifications, ...extra,
  }));
  return { ...hook, updateNotifications };
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T20:00:00Z"));
  global.fetch = vi.fn(async (url) => {
    const ts = Number(/\/timingsByCity\/(\d+)/.exec(url)[1]);
    return { ok: true, json: async () => aladhanFor(ts) };
  });
});
afterEach(() => { vi.useRealTimers(); });

describe("usePrayer — times stay current and survive offline", () => {
  it("refreshes to the new day's times after midnight while the app stays open", async () => {
    const { result } = setup();
    await flush();
    expect(result.current.prayerTimes.Fajr).toBe("05:13");

    act(() => { vi.setSystemTime(new Date("2026-12-14T00:05:00Z")); });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(result.current.prayerTimes.Fajr).toBe("05:14");
  });

  it("mirrors times to the reminder cron with the location's day and zone", async () => {
    const { updateNotifications } = setup();
    await flush();
    const next = updateNotifications.mock.calls.at(-1)[0]({});
    expect(next.prayerTimes).toMatchObject({ date: "2026-12-13", tz: "UTC", times: { Fajr: "05:13" } });
  });

  it("renders today's cached times without a network call", async () => {
    setup();
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    global.fetch.mockClear();
    const second = setup();
    await flush();
    expect(second.result.current.prayerTimes.Fajr).toBe("05:13");
    expect(second.result.current.prayerRestoring).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("keeps showing yesterday's cached times when the refresh fails offline", async () => {
    setup();
    await flush();
    act(() => { vi.setSystemTime(new Date("2026-12-14T09:00:00Z")); });
    global.fetch = vi.fn(async () => { throw new TypeError("offline"); });
    const second = setup();
    await flush();
    expect(second.result.current.prayerTimes.Fajr).toBe("05:13");
    expect(second.result.current.restoreFailed).toBe(false);
  });
});
