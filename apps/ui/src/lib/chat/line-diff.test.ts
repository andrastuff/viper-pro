import { describe, expect, it } from "vitest";
import { diffText, extractFileDiff, MAX_DIFF_LINES, splitLines } from "./line-diff";

describe("splitLines", () => {
  it("handles empty strings", () => {
    expect(splitLines("")).toEqual([]);
  });

  it("handles single line without newline", () => {
    expect(splitLines("hello")).toEqual(["hello"]);
  });

  it("strips single trailing newline", () => {
    expect(splitLines("hello\n")).toEqual(["hello"]);
    expect(splitLines("hello\r\n")).toEqual(["hello"]);
  });

  it("splits multiple lines with LF and CRLF", () => {
    expect(splitLines("foo\nbar\nbaz")).toEqual(["foo", "bar", "baz"]);
    expect(splitLines("foo\r\nbar\r\nbaz\r\n")).toEqual(["foo", "bar", "baz"]);
  });
});

describe("diffText LCS diffing", () => {
  it("produces context lines for identical text", () => {
    const hunk = diffText("alpha\nbeta", "alpha\nbeta");
    expect(hunk.additions).toBe(0);
    expect(hunk.deletions).toBe(0);
    expect(hunk.lines).toHaveLength(2);
    expect(hunk.lines[0]).toEqual({ type: "context", content: "alpha", oldLineNumber: 1, newLineNumber: 1 });
    expect(hunk.lines[1]).toEqual({ type: "context", content: "beta", oldLineNumber: 2, newLineNumber: 2 });
  });

  it("produces delete and add lines for replacement", () => {
    const hunk = diffText("const x = 1;", "const x = 2;");
    expect(hunk.deletions).toBe(1);
    expect(hunk.additions).toBe(1);
    expect(hunk.lines[0]).toEqual({ type: "delete", content: "const x = 1;", oldLineNumber: 1 });
    expect(hunk.lines[1]).toEqual({ type: "add", content: "const x = 2;", newLineNumber: 1 });
  });

  it("handles pure additions and pure deletions", () => {
    const addHunk = diffText("", "line 1\nline 2");
    expect(addHunk.additions).toBe(2);
    expect(addHunk.deletions).toBe(0);
    expect(addHunk.lines.every((l) => l.type === "add")).toBe(true);

    const delHunk = diffText("line 1\nline 2", "");
    expect(delHunk.deletions).toBe(2);
    expect(delHunk.additions).toBe(0);
    expect(delHunk.lines.every((l) => l.type === "delete")).toBe(true);
  });

  it("flags diffs exceeding MAX_DIFF_LINES", () => {
    const largeOld = new Array(MAX_DIFF_LINES + 5).fill("line").join("\n");
    const hunk = diffText(largeOld, "new line");
    expect(hunk.isTooLarge).toBe(true);
    expect(hunk.lines).toEqual([]);
    expect(hunk.deletions).toBe(MAX_DIFF_LINES + 5);
  });
});

describe("extractFileDiff", () => {
  it("returns null for non-file tools", () => {
    expect(extractFileDiff("os_shell", { command: "ls" })).toBeNull();
    expect(extractFileDiff("os_file_read", { path: "a.ts" })).toBeNull();
    expect(extractFileDiff("os_file_write", undefined)).toBeNull();
  });

  it("handles os_file_write new file and overwrite", () => {
    const newFile = extractFileDiff("os_file_write", { path: "src/new.ts", content: "export const a = 1;\nexport const b = 2;" });
    expect(newFile).not.toBeNull();
    expect(newFile?.mode).toBe("create");
    expect(newFile?.label).toBe("file baru");
    expect(newFile?.path).toBe("src/new.ts");
    expect(newFile?.totalAdditions).toBe(2);
    expect(newFile?.totalDeletions).toBe(0);
    expect(newFile?.hunks[0].lines).toHaveLength(2);

    const overwrite = extractFileDiff("os_file_write", { path: "src/new.ts", content: "hello", overwrite: true });
    expect(overwrite?.mode).toBe("overwrite");
    expect(overwrite?.label).toBe("ditulis ulang");
  });

  it("handles os_file_write exceeding max lines", () => {
    const largeContent = new Array(500).fill("test").join("\n");
    const diff = extractFileDiff("os_file_write", { path: "big.txt", content: largeContent });
    expect(diff?.isTooLarge).toBe(true);
    expect(diff?.totalAdditions).toBe(500);
  });

  it("handles os_file_edit mode (a) target and replacement", () => {
    const edit = extractFileDiff("os_file_edit", {
      path: "config.json",
      target: '"debug": false',
      replacement: '"debug": true',
    });
    expect(edit?.mode).toBe("edit");
    expect(edit?.path).toBe("config.json");
    expect(edit?.totalAdditions).toBe(1);
    expect(edit?.totalDeletions).toBe(1);
    expect(edit?.hunks[0].lines).toEqual([
      { type: "delete", content: '"debug": false', oldLineNumber: 1 },
      { type: "add", content: '"debug": true', newLineNumber: 1 },
    ]);
  });

  it("handles os_file_edit mode (b) edits array", () => {
    const multiEdit = extractFileDiff("os_file_edit", {
      path: "app.ts",
      edits: [
        { target: "foo", replacement: "bar" },
        { target: "num: 1", replacement: "num: 2" },
      ],
    });
    expect(multiEdit?.mode).toBe("edit");
    expect(multiEdit?.label).toBe("2 perubahan");
    expect(multiEdit?.hunks).toHaveLength(2);
    expect(multiEdit?.hunks[0].header).toBe("edit 1 dari 2");
    expect(multiEdit?.hunks[1].header).toBe("edit 2 dari 2");
    expect(multiEdit?.totalAdditions).toBe(2);
    expect(multiEdit?.totalDeletions).toBe(2);
  });

  it("handles os_file_edit mode (c) startLine and endLine", () => {
    // Insert: endLine < startLine
    const insert = extractFileDiff("os_file_edit", {
      path: "src/index.ts",
      startLine: 10,
      endLine: 9,
      replacement: "// inserted line",
    });
    expect(insert?.label).toBe("baris 10 disisipkan");
    expect(insert?.totalAdditions).toBe(1);
    expect(insert?.totalDeletions).toBe(0);

    // Single line replace
    const single = extractFileDiff("os_file_edit", {
      path: "src/index.ts",
      startLine: 15,
      endLine: 15,
      replacement: "const y = 20;",
    });
    expect(single?.label).toBe("baris 15 diganti");
    expect(single?.totalDeletions).toBe(1);

    // Multi line replace with target
    const rangeTarget = extractFileDiff("os_file_edit", {
      path: "src/index.ts",
      startLine: 5,
      endLine: 7,
      target: "line 5\nline 6\nline 7",
      replacement: "line 5 mod\nline 6 mod",
    });
    expect(rangeTarget?.label).toBe("baris 5-7 diganti");
    expect(rangeTarget?.totalDeletions).toBe(3);
    expect(rangeTarget?.totalAdditions).toBe(2);
  });
});
