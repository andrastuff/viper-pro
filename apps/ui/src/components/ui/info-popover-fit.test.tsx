import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InfoPopover } from "./info-popover";

/** jsdom has no layout: give the panel the box a browser measures before any correction. */
function mount(left: number, width: number, viewport: number) {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(viewport);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(left, 60, width, 300));
  render(<InfoPopover title="Penggunaan token" align="end">isi</InfoPopover>);
  fireEvent.click(screen.getByRole("button", { name: "Info" }));
  return screen.getByRole("dialog");
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("InfoPopover stays inside the window", () => {
  it("moves right when its left side is cut off (360 px phone, 2026-12-30)", () => {
    expect(mount(-50, 320, 360).style.transform).toBe("translateX(58px)");
  });

  it("moves left when its right side is cut off", () => {
    expect(mount(200, 288, 400).style.transform).toBe("translateX(-96px)");
  });

  it("keeps the left side readable when it is wider than the window", () => {
    expect(mount(-20, 400, 360).style.transform).toBe("translateX(28px)");
  });

  it("is never taller than the room below it, and scrolls instead (its last buttons were unreachable on a short phone)", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(640);
    const panel = mount(20, 288, 320);
    expect(panel.style.maxHeight).toBe("572px");
    expect(panel.className).toContain("overflow-y-auto");
  });

  it("keeps a usable height when its trigger is at the bottom of the window", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(100);
    expect(mount(20, 288, 320).style.maxHeight).toBe("240px");
  });

  it("does not move a panel that fits, and measures again after a resize", () => {
    const panel = mount(500, 320, 1440);
    expect(panel.style.transform).toBe("");
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(700);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(panel.style.transform).toBe("translateX(-128px)");
  });
});
