import { describe, expect, it } from "vitest";
import { buildEditorDiff, changeMarkers } from "./editor-diff";

describe("buildEditorDiff", () => {
  it("shows every line with old/new numbers and marks additions", () => {
    const d = buildEditorDiff("a\nb\nc\n", "a\nb\nNEW\nc\n");
    expect(d.rows.map(r => r.type)).toEqual(["context", "context", "add", "context"]);
    expect(d.rows[2]).toMatchObject({ newLine: 3, text: "NEW" });
    expect(d.rows[2]!.oldLine).toBeUndefined();
    expect(d.rows[3]).toMatchObject({ oldLine: 3, newLine: 4 });
    expect(d).toMatchObject({ additions: 1, deletions: 0 });
  });

  it("handles replacement, empty base (new file) and identical text", () => {
    const r = buildEditorDiff("x\ny\n", "x\nz\n");
    expect(r.rows.map(row => row.type)).toEqual(["context", "delete", "add"]);
    expect(buildEditorDiff("", "one\ntwo\n")).toMatchObject({ additions: 2, deletions: 0 });
    expect(buildEditorDiff("same\n", "same\n").rows.every(row => row.type === "context")).toBe(true);
  });

  it("keeps blank lines in the changed middle", () => {
    const d = buildEditorDiff("a\n\n\nb\n", "a\n\nX\n\nb\n");
    expect(d.rows.filter(r => r.type !== "context").map(r => r.text)).toEqual(["X"]);
  });

  it("falls back for a huge changed middle without hanging", () => {
    const base = Array.from({ length: 600 }, (_, i) => `a${i}`).join("\n");
    const next = Array.from({ length: 600 }, (_, i) => `b${i}`).join("\n");
    expect(buildEditorDiff(base, next)).toMatchObject({ additions: 600, deletions: 600 });
  });
});

describe("changeMarkers", () => {
  it("groups consecutive changes and classifies them", () => {
    const d = buildEditorDiff("a\nb\nc\nd\ne\n", "a\nB\nc\nd\nE\nF\n");
    const m = changeMarkers(d.rows);
    expect(m.map(x => x.kind)).toEqual(["modify", "modify"]);
    expect(m[0]).toMatchObject({ start: 1, end: 2 });
    expect(changeMarkers(buildEditorDiff("a\n", "a\n").rows)).toEqual([]);
  });
});
