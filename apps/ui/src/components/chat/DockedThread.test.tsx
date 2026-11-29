import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./Thread", () => ({ Thread: ({ compact }: { compact?: boolean }) => <div data-testid="thread" data-compact={String(Boolean(compact))} /> }));
import { DockedThread } from "./DockedThread";

let observed: { callback: ResizeObserverCallback; el: Element }[] = [];
beforeEach(() => {
  observed = [];
  vi.stubGlobal("ResizeObserver", class { constructor(private readonly callback: ResizeObserverCallback) {} observe(el: Element) { observed.push({ callback: this.callback, el }); } disconnect() {} unobserve() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("DockedThread", () => {
  it("floats the dock over the thread and exposes its height so messages can pad for it", () => {
    const { container, getByTestId, getByText } = render(<DockedThread compact onSuggestion={() => undefined} dock={<div>composer</div>} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("relative");
    expect(getByTestId("thread").getAttribute("data-compact")).toBe("true");
    const dockWrapper = getByText("composer").parentElement as HTMLElement;
    expect(dockWrapper.className).toMatch(/absolute/);
    expect(dockWrapper.className).toMatch(/bottom-0/);
    expect(dockWrapper.className).toMatch(/pointer-events-none/); // clicks pass through to the messages behind it
    expect(root.style.getPropertyValue("--dock-h")).toBe("0px");

    const watched = observed.find((o) => o.el === dockWrapper)!;
    act(() => watched.callback([{ contentRect: { height: 143.6 } } as ResizeObserverEntry], {} as ResizeObserver));
    expect(root.style.getPropertyValue("--dock-h")).toBe("144px");
    act(() => watched.callback([{ contentRect: { height: 90 } } as ResizeObserverEntry], {} as ResizeObserver));
    expect(root.style.getPropertyValue("--dock-h")).toBe("90px"); // banners closing shrink the reserved space
  });
});
