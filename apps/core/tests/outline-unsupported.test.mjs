// os_code_outline on a non-code file is a normal "no symbols" answer with a hint, not a tool failure.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { codeOutline } from "../src/tools/os/files/outline.ts";

test("json/yaml/txt files return supported:false with a hint instead of throwing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outline-"));
  try {
    for (const name of ["a.json", "b.yaml", "c.txt"]) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, "{\"x\": 1}\n");
      const res = await codeOutline({ path: file, query: "x" });
      assert.equal(res.supported, false, name);
      assert.deepEqual(res.symbols, []);
      assert.match(res.hint, /os_grep/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("supported files are unchanged; binary files still fail with a readable detail", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outline-"));
  try {
    const ts = path.join(dir, "m.ts");
    fs.writeFileSync(ts, "export function hello() { return 1; }\n");
    const res = await codeOutline({ path: ts });
    assert.equal(res.supported, undefined);
    assert.equal(res.symbols[0].name, "hello");
    const bin = path.join(dir, "b.ts");
    fs.writeFileSync(bin, Buffer.from([0, 1, 2, 3]));
    await assert.rejects(() => codeOutline({ path: bin }), error => /UTF-8/.test(error.detail));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
