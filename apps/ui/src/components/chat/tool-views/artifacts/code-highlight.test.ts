import { describe, expect, it } from "vitest";
import { tokenizeLine } from "./code-highlight";

const join = (line: string, ext: string) => tokenizeLine(line, ext).map(t => t.text).join("");

describe("tokenizeLine", () => {
  it("keeps the original text exactly (tokens concatenate back to the line)", () => {
    const samples = ["const x = 1; // hi", "return foo(\"a\\\"b\")", "  if (a >= 10) {", ""];
    for (const line of samples) expect(join(line, "ts")).toBe(line);
  });

  it("tags keywords, strings, numbers, calls and types", () => {
    const kinds = tokenizeLine("const n: number = parse(\"x\", 42)", "ts").filter(t => t.kind !== "punct" && t.kind !== "text");
    expect(kinds).toEqual([
      { kind: "keyword", text: "const" },
      { kind: "type", text: "number" },
      { kind: "fn", text: "parse" },
      { kind: "string", text: "\"x\"" },
      { kind: "number", text: "42" },
    ]);
  });

  it("treats // as a comment in ts and # in py", () => {
    expect(tokenizeLine("x // note", "ts").at(-1)).toEqual({ kind: "comment", text: "// note" });
    expect(tokenizeLine("x # note", "py").at(-1)).toEqual({ kind: "comment", text: "# note" });
  });

  it("does not run past an unterminated string", () => {
    expect(join("say \"open", "ts")).toBe("say \"open");
  });
});
