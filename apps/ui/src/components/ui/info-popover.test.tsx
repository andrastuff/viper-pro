import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { InfoPopover } from "./info-popover";

describe("InfoPopover", () => {
  it("opens on click and closes on outside click or Escape", () => {
    render(
      <div>
        <span>Outside</span>
        <InfoPopover title="Memori Proyek" description="Catatan teknis khusus proyek ini." label="Info Memori Proyek" />
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "Info Memori Proyek" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Memori Proyek" })).toBeTruthy();
    expect(screen.getByText("Catatan teknis khusus proyek ini.")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.pointerDown(screen.getByText("Outside"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
