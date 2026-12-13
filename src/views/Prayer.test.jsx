// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import Prayer from "./Prayer";

// Mock the notifications module so importing Prayer doesn't pull in the real
// Firebase SDK (firebase.js runs initializeFirestore at import, which needs
// IndexedDB). RemindersPanel calls the first three on mount.
vi.mock("../lib/notifications", () => ({
  isIosNeedsInstall: () => false,
  isNotificationsSupported: async () => false,
  currentPermission: () => "default",
  requestPermissionAndToken: async () => ({ token: "t", timezone: "UTC" }),
}));

const PRAYER_TIMES = {
  Fajr: "05:00",
  Sunrise: "06:30",
  Dhuhr: "13:00",
  Asr: "16:30",
  Maghrib: "19:00",
  Isha: "20:30",
  Lastthird: "03:00",
};

// A full prop bag so the component renders every branch without throwing.
// The regression this guards: props that Planner passes (jamaahTimes /
// setJamaahTime, setPrayerCalc) must be destructured in the signature —
// a bare-identifier reference would ReferenceError on render.
function makeProps(overrides = {}) {
  return {
    prayerTimes: PRAYER_TIMES,
    prayerLog: {},
    prayerLoading: false,
    prayerError: null,
    editingCity: false,
    setEditingCity: vi.fn(),
    cityInput: "",
    countryInput: "",
    nextPrayer: null,
    setCityInput: vi.fn(),
    setCountryInput: vi.fn(),
    fetchPrayers: vi.fn(),
    fetchByGeo: vi.fn(),
    prayerMethod: 2,
    prayerSchool: 1,
    setPrayerCalc: vi.fn(),
    jamaahTimes: {},
    setJamaahTime: vi.fn(),
    togglePrayerLog: vi.fn(),
    togglePrayerLogOnDay: vi.fn(),
    prayerDoneToday: () => false,
    canMarkPrayer: () => true,
    canMarkPrayerOnDay: () => true,
    prayerStreak: () => 0,
    prayerRestoring: false,
    notifications: {},
    updateNotifications: vi.fn(),
    ...overrides,
  };
}

beforeEach(cleanup);

// The three set-once controls live behind one "Prayer settings" row now.
const openSettings = () => fireEvent.click(screen.getByRole("button", { name: /Prayer settings/ }));

describe("Prayer view", () => {
  it("keeps settings behind one summary row and shows the jamāʿah editor in its dialog", () => {
    render(<Prayer {...makeProps({ jamaahTimes: { Fajr: "05:30" } })} />);
    // The jamāʿah editor is inside the daily (prayerTimes && !editingCity)
    // branch — the exact code path that referenced setJamaahTime/jamaahTimes.
    expect(screen.queryByText("Jamāʿah times")).toBeNull();
    expect(screen.getByText(/Reminders off · Ḥanafī Asr · 1 jamāʿah time/)).toBeTruthy();
    openSettings();
    expect(screen.getByRole("dialog", { name: "Prayer settings" })).toBeTruthy();
    expect(screen.getByText("Jamāʿah times")).toBeTruthy();
  });

  it("routes jamāʿah time edits through setJamaahTime", () => {
    const setJamaahTime = vi.fn();
    render(<Prayer {...makeProps({ setJamaahTime })} />);
    openSettings();
    const fajrInput = screen.getByLabelText("Fajr jamāʿah time");
    fireEvent.change(fajrInput, { target: { value: "05:30" } });
    expect(setJamaahTime).toHaveBeenCalledWith("Fajr", "05:30");
  });

  it("shows the reminders diagnostic (device count + test button) only when enabled", () => {
    render(<Prayer {...makeProps({ notifications: { prayer: { enabled: true }, fcmTokens: ["tok1"] } })} />);
    expect(screen.getByText(/^Reminders on/)).toBeTruthy();
    openSettings();
    expect(screen.getByText("Send a test")).toBeTruthy();
    // The device-count line renders as split text nodes ("✓" span + count),
    // so match the whole line via its element textContent.
    expect(
      screen.getByText((_content, el) => el?.textContent === "✓ 1 device registered")
    ).toBeTruthy();
    expect(screen.getByText(/checks permission \+ display/)).toBeTruthy();
  });

  it("hides the reminders diagnostic when reminders are off", () => {
    render(<Prayer {...makeProps({ notifications: {} })} />);
    openSettings();
    expect(screen.getByText("Prayer reminders")).toBeTruthy();
    expect(screen.queryByText("Send a test")).toBeNull();
  });

  it("routes calculation-method changes through setPrayerCalc", () => {
    const setPrayerCalc = vi.fn();
    render(<Prayer {...makeProps({ setPrayerCalc })} />);
    openSettings();
    fireEvent.change(screen.getByLabelText("Calculation method"), { target: { value: "3" } });
    expect(setPrayerCalc).toHaveBeenCalledWith(3, 1);
    fireEvent.change(screen.getByLabelText("Asr (madhab)"), { target: { value: "0" } });
    expect(setPrayerCalc).toHaveBeenCalledWith(2, 0);
  });

  it("shows a restoring placeholder (not the empty form) while the saved location loads", () => {
    render(<Prayer {...makeProps({ prayerTimes: null, prayerRestoring: true })} />);
    expect(screen.getByText("Restoring your location…")).toBeTruthy();
    expect(screen.queryByText("Set your location")).toBeNull();
  });

  it("renders per-prayer reminder chips when enabled and routes a toggle through updateNotifications", () => {
    const updateNotifications = vi.fn();
    render(<Prayer {...makeProps({ notifications: { prayer: { enabled: true } }, updateNotifications })} />);
    openSettings();
    // "Which prayers" section appears only when reminders are on.
    expect(screen.getByText("Which prayers")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^Fajr reminder/));
    expect(updateNotifications).toHaveBeenCalledTimes(1);
    // The updater flips Fajr to false (it defaults on).
    const updater = updateNotifications.mock.calls[0][0];
    const next = updater({ prayer: { enabled: true } });
    expect(next.prayer.perPrayer.Fajr).toBe(false);
    expect(next.prayer.enabled).toBe(true);
  });

  it("logs Tahajjud from a row in the 7-day tracker (no separate card)", () => {
    const togglePrayerLogOnDay = vi.fn();
    const today = new Date();
    const d = (n) => {
      const x = new Date(today); x.setDate(x.getDate() + n);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    };
    render(<Prayer {...makeProps({ togglePrayerLogOnDay, prayerLog: { Tahajjud: [d(-2)] } })} />);
    expect(screen.queryByText(/Voluntary ·/)).toBeNull();
    expect(screen.getByText("after 03:00")).toBeTruthy(); // last third, under the name
    fireEvent.click(screen.getByRole("button", { name: `Mark Tahajjud as prayed on ${d(-1)}` }));
    expect(togglePrayerLogOnDay).toHaveBeenCalledWith("Tahajjud", d(-1));
    expect(screen.getByRole("button", { name: `Marked Tahajjud on ${d(-2)} — tap to unmark` })).toBeTruthy();
    // No Tarawih row outside Ramadan.
    expect(screen.queryByText("Tarawih")).toBeNull();
  });
});

describe("Prayer view — Ramadan mode", () => {
  // Only Date is faked, so RemindersPanel's async effects still settle.
  // 2027-02-10 is 3 Ramadan 1448 (Umm al-Qura): the tracker spans
  // 02-04..02-10, and the first tarawih night is 02-07 (eve of 1 Ramadan).
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2027, 1, 10, 21, 0)); });
  afterEach(() => { vi.useRealTimers(); });
  const ram = { kind: "ramadan", day: 3, lastTen: false };

  it("adds a Tarawih row to the tracker, loggable only on tarawih nights", () => {
    const togglePrayerLogOnDay = vi.fn();
    render(<Prayer {...makeProps({ ramadan: ram, togglePrayerLogOnDay, prayerLog: { Tarawih: ["2027-02-07"] } })} />);
    expect(screen.getByText("Tarawih")).toBeTruthy();
    expect(screen.getByText("after 20:30")).toBeTruthy(); // after Isha
    expect(screen.getByText("Tahajjud")).toBeTruthy();    // still there
    // Before Ramadan: no button at all. A tarawih night: logs to Tarawih.
    expect(screen.queryByRole("button", { name: /Tarawih .*2027-02-05/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark Tarawih as prayed on 2027-02-08" }));
    expect(togglePrayerLogOnDay).toHaveBeenCalledWith("Tarawih", "2027-02-08");
    // % is over the 4 tarawih nights in the window (02-07..02-10), not all 7.
    expect(screen.getByText("25%")).toBeTruthy();
  });

  it("drops the Tarawih row on Eid", () => {
    render(<Prayer {...makeProps({ ramadan: { kind: "eid" } })} />);
    expect(screen.queryByText("Tarawih")).toBeNull();
    expect(screen.getByText("Tahajjud")).toBeTruthy();
  });

  it("routes the Hijri moon-sighting offset through setHijriOffset and summarises it", () => {
    const setHijriOffset = vi.fn();
    render(<Prayer {...makeProps({ hijriOffset: -1, setHijriOffset })} />);
    expect(screen.getByText(/Hijri −1/)).toBeTruthy();
    openSettings();
    expect(screen.getByText("Today is 2 Ramadan 1448 AH")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Hijri date (moon sighting)"), { target: { value: "0" } });
    expect(setHijriOffset).toHaveBeenCalledWith(0);
  });
});
