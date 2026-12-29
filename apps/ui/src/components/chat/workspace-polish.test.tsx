import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { updatePrefs } from "@/lib/prefs";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { SettingsDialog } from "./SettingsDialog";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); updatePrefs({ locale: "id" }); });

it("respects Markdown column alignment in both header and data cells", () => {
  render(<MarkdownRenderer content={"| Modul | Status | Tes |\n| --- | :---: | ---: |\n| Login | OK | 12 |"} />);
  for (const role of ["columnheader", "cell"]) {
    const cells = screen.getAllByRole(role);
    expect(cells[1]?.classList.contains("text-center")).toBe(true);
    expect(cells[2]?.classList.contains("text-right")).toBe(true);
  }
});

it("labels code copy controls in the selected language without modifying code", () => {
  updatePrefs({ locale: "en" });
  render(<MarkdownRenderer content={"```ts\nconst a = 2;\n```"} />);
  expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  expect(document.querySelector("pre code")?.textContent).toBe("const a = 2;");
});

it("moves keyboard focus with the active settings tab and closes with Escape", () => {
  vi.stubEnv("NEXT_PUBLIC_VIPER_DRIVER", "mock");
  const onClose = vi.fn();
  render(<ChatProvider><SettingsDialog open initialTab="general" onClose={onClose} /></ChatProvider>);
  const active = screen.getByRole("tab", { selected: true });
  const tabs = screen.getAllByRole("tab");
  const next = tabs[tabs.indexOf(active) + 1]!;
  active.focus();
  fireEvent.keyDown(active, { key: "ArrowRight" });
  expect(next.getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(next);
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(next.id);
  fireEvent.keyDown(next, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(active);
  fireEvent.keyDown(active, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});
