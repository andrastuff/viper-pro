import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FolderWatcher, classifyDocument } from "../src/watcher/folder-watcher.ts";

test("classifies documents by name", () => {
  assert.equal(classifyDocument("Invoice-0042.pdf"), "invoice");
  assert.equal(classifyDocument("rekening koran Okt.pdf"), "bank_statement");
  assert.equal(classifyDocument("KTP budi.jpg"), "ktp");
  assert.equal(classifyDocument("foto.png"), "other");
});

test("reports new settled files once; ignores old, partial, duplicate-content and empty files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-watch-"));
  try {
    await fs.writeFile(path.join(dir, "old-invoice.pdf"), "old");
    let clock = 1_000_000; const got = [];
    const w = new FolderWatcher({ dirs: [dir], settleMs: 5000, now: () => clock, onFile: f => { got.push(f); } });
    assert.equal(await w.scan(), 0); // priming pass
    await fs.writeFile(path.join(dir, "invoice-1.pdf"), "hello");
    await fs.writeFile(path.join(dir, "big.pdf.crdownload"), "partial");
    await fs.writeFile(path.join(dir, "empty.pdf"), "");
    await fs.writeFile(path.join(dir, "notes.txt"), "skip");
    assert.equal(await w.scan(), 0); clock += 1000;
    assert.equal(await w.scan(), 0); // still within settle window
    clock += 6000;
    assert.equal(await w.scan(), 1);
    assert.equal(got[0].name, "invoice-1.pdf"); assert.equal(got[0].kind, "invoice"); assert.equal(got[0].sha256.length, 64);
    assert.equal(await w.scan(), 0); // not reported twice
    await fs.writeFile(path.join(dir, "invoice-copy.pdf"), "hello"); // same content
    clock += 1000; await w.scan(); clock += 6000;
    assert.equal(await w.scan(), 0); assert.equal(got.length, 1);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a file still growing is not reported until it settles", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-watch-"));
  try {
    let clock = 0; const got = [];
    const w = new FolderWatcher({ dirs: [dir], settleMs: 5000, now: () => clock, onFile: f => { got.push(f); } });
    await w.scan();
    const file = path.join(dir, "faktur.pdf");
    await fs.writeFile(file, "a"); await w.scan();
    clock += 6000; await fs.writeFile(file, "ab"); await w.scan(); // size changed: timer restarts
    clock += 3000; assert.equal(await w.scan(), 0);
    clock += 3000; assert.equal(await w.scan(), 1);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
