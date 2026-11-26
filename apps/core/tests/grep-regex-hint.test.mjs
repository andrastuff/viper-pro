// An empty literal search for a regex-looking pattern says how to search it as a regex (it misled an agent before).
import assert from "node:assert/strict";
import test from "node:test";
import { regexHint } from "../src/tools/os/files/grep.ts";

test("regex-looking patterns with no literal match get a hint", () => {
  for (const pattern of ["GEMINI_API_KEY|GOOGLE_API_KEY", "fallback|retry", "foo.*bar", "\\bword\\b", "^import", "end$", "(?:a|b)", "[0-9]+"]) {
    assert.ok(regexHint(pattern, false, 0), pattern);
    assert.ok(regexHint(pattern, undefined, 0), `${pattern} (isRegex omitted)`);
  }
});

test("no hint for plain text, for regex searches, or when something matched", () => {
  for (const pattern of ["hydrogen", "a | b", "file.ts", "C:\\Program Files", "user@example.com", "x|"]) {
    assert.equal(regexHint(pattern, false, 0), undefined, pattern);
  }
  assert.equal(regexHint("a|b", true, 0), undefined);
  assert.equal(regexHint("a|b", false, 3), undefined);
});
