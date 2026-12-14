// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import TasbihCounter, { TASBIH_STORAGE_KEY } from "./TasbihCounter";

const TODAY = "2026-12-14";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 14, 13, 30));
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const counter = () => screen.getByRole("button", { name: /^Count |complete\. Tap/ });
// The tap target is the same DOM node across renders — look it up once
// (getByRole per tap is slow enough to time out a 100-tap test under load).
const tapTimes = (n) => { const btn = counter(); for (let i = 0; i < n; i++) fireEvent.click(btn); };

function setup(over = {}) {
  const props = { onClose: vi.fn(), onCommit: vi.fn(), todayCount: 0, ...over };
  const utils = render(<TasbihCounter {...props} />);
  return { props, ...utils };
}

describe("TasbihCounter", () => {
  it("counts the after-prayer sequence and saves each finished set", () => {
    const { props } = setup();
    expect(counter().getAttribute("aria-label")).toBe("Count SubḥānAllāh: 0 of 33");
    tapTimes(33);
    expect(props.onCommit).toHaveBeenLastCalledWith(33, TODAY);
    expect(counter().getAttribute("aria-label")).toBe("Count Al-ḥamdu lillāh: 0 of 33");
    tapTimes(33 + 34);
    expect(props.onCommit).toHaveBeenCalledTimes(3);
    expect(props.onCommit).toHaveBeenLastCalledWith(34, TODAY);
    expect(screen.getByText("Complete ✓")).toBeTruthy();
  });

  it("shows today's saved total plus unsaved taps, and saves the rest on close", () => {
    const { props, unmount } = setup({ todayCount: 100 });
    tapTimes(5);
    expect(screen.getByText("105")).toBeTruthy();
    expect(props.onCommit).not.toHaveBeenCalled();
    unmount();
    expect(props.onCommit).toHaveBeenCalledWith(5, TODAY);
  });

  it("undo takes back a tap; Escape and the close button call onClose", () => {
    const { props } = setup();
    tapTimes(3);
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(counter().getAttribute("aria-label")).toBe("Count SubḥānAllāh: 2 of 33");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close tasbih" }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("switching dhikr starts a fresh count", () => {
    setup();
    tapTimes(4);
    fireEvent.click(screen.getByRole("button", { name: "Istighfār" }));
    expect(counter().getAttribute("aria-label")).toBe("Count Astaghfirullāh: 0 of 100");
    fireEvent.click(screen.getByRole("button", { name: "Free count" }));
    tapTimes(2);
    expect(counter().getAttribute("aria-label")).toBe("Count Free count: 2");
  });

  it("resumes a stored session and saves taps left over from yesterday", () => {
    localStorage.setItem(TASBIH_STORAGE_KEY, JSON.stringify({ day: "2026-12-13", presetId: "istighfar", step: 0, count: 40, pending: 40 }));
    const { props, unmount } = setup();
    expect(props.onCommit).toHaveBeenCalledWith(40, "2026-12-13");
    expect(counter().getAttribute("aria-label")).toBe("Count Astaghfirullāh: 0 of 100");
    tapTimes(7);
    unmount();
    // Today's count survives the reload…
    const { props: p2, unmount: u2 } = setup();
    expect(counter().getAttribute("aria-label")).toBe("Count Astaghfirullāh: 7 of 100");
    u2();
    // …and was saved once, not again on the second open.
    expect(props.onCommit).toHaveBeenCalledWith(7, TODAY);
    expect(p2.onCommit).not.toHaveBeenCalled();
  });
});
