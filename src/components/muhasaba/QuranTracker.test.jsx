// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import QuranTracker from "./QuranTracker";

// 2027-02-05: Eid al-Fitr (Umm al-Qura) is 2027-03-09, inside the 120-day
// window, so a fresh khatm target defaults to "By Eid".
const TODAY = "2027-02-05";
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2027, 1, 5, 21, 0)); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const log = (m) => Object.fromEntries(Object.entries(m).map(([d, n]) => [d, { quranRead: n }]));
const khatm = { mode: "khatm", totalPages: 604, startPage: 101, startDate: "2027-02-01", deadline: "2027-02-10", perDay: 5 };

function setup(over = {}) {
  const props = {
    open: true, onClose: vi.fn(), day: TODAY, today: TODAY,
    entry: { quranRead: 4, quranPages: "" }, updateEntry: vi.fn(),
    muhasaba: log({ "2027-02-01": 10, "2027-02-03": 20, [TODAY]: 4 }),
    goal: khatm, setGoal: vi.fn(), hijriOffset: 0,
    ...over,
  };
  render(<QuranTracker {...props} />);
  return props;
}

describe("QuranTracker", () => {
  it("shows khatm progress, today's quota and the pace", () => {
    setup();
    expect(screen.getByText("134")).toBeTruthy();
    expect(screen.getByText("/ 604 pages")).toBeTruthy();
    expect(screen.getByText("79 pages a day finishes it by Wed 10 Feb.")).toBeTruthy();
    expect(screen.getByText("of 79 pages for today")).toBeTruthy();
    expect(screen.getByText(/you'd finish around .* — after your deadline\./)).toBeTruthy();
    expect(screen.getByRole("img", { name: /Pages read, last 7 days: .*Fri 4/ })).toBeTruthy();
  });

  it("logs the day's pages and the optional note through updateEntry", () => {
    const { updateEntry } = setup();
    fireEvent.click(screen.getByRole("button", { name: "One page more" }));
    expect(updateEntry).toHaveBeenCalledWith({ quranRead: 5 });
    fireEvent.change(screen.getByLabelText("What did you read? (optional)"), { target: { value: "Al-Mulk" } });
    expect(updateEntry).toHaveBeenCalledWith({ quranPages: "Al-Mulk" });
  });

  it("with no target, opens the form and saves a 'finish by Eid' khatm by default", () => {
    const { setGoal } = setup({ goal: null });
    expect(screen.getByText(/Set a target below/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /By Eid · 9 Mar/, pressed: true })).toBeTruthy();
    expect(screen.getByText("The 4 pages you logged today count toward this target.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    expect(setGoal).toHaveBeenCalledWith({
      mode: "khatm", totalPages: 604, startPage: 1, startDate: TODAY, deadline: "2027-03-09", perDay: 5,
    });
  });

  it("lets the user switch to a pages-per-day target", () => {
    const { setGoal } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Pages per day" }));
    fireEvent.click(screen.getByRole("button", { name: "20 · a juz" }));
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    expect(setGoal).toHaveBeenCalledWith(expect.objectContaining({ mode: "daily", perDay: 20, startDate: TODAY, deadline: null }));
  });

  it("changing only the deadline keeps the history counting", () => {
    const { setGoal } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "60 days" }));
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    expect(setGoal).toHaveBeenCalledWith({ ...khatm, deadline: "2027-04-05" });
  });

  it("offers a new khatm once finished, and can remove the target", () => {
    const { setGoal } = setup({ goal: { ...khatm, startPage: 600 } });
    expect(screen.getByText("Khatm complete — al-ḥamdu lillāh.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start a new khatm" }));
    // Today's pages finished the old one, so the new one counts from tomorrow.
    expect(setGoal).toHaveBeenCalledWith(expect.objectContaining({ startPage: 1, startDate: "2027-02-06", deadline: null }));
    cleanup();
    const second = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove target" }));
    expect(second.setGoal).toHaveBeenCalledWith(null);
  });
});
