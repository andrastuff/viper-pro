import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EditorDiffView } from "./EditorDiffView";

describe("EditorDiffView", () => {
  it("renders added rows with + marker and numbers, plus a ruler mark", () => {
    const { container } = render(<EditorDiffView base={"a\nb\n"} current={"a\nNEW\nb\n"} ext="ts" />);
    expect(screen.getByText("NEW")).toBeTruthy();
    expect(container.querySelectorAll("button").length).toBe(1);
    expect(container.textContent).toContain("+");
  });
  it("says so when nothing changed", () => {
    render(<EditorDiffView base="same" current="same" ext="ts" />);
    expect(screen.getByText("Tidak ada perubahan.")).toBeTruthy();
  });
});
