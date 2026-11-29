import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isInsideWorkspace } from "./workspace-path";

let base = "", root = "";
beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "viper-ws-"));
  root = path.join(base, "repo");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(base, "repo-evil"));
  fs.mkdirSync(path.join(base, "outside"));
  fs.symlinkSync(path.join(base, "outside"), path.join(root, "link"));
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

describe("isInsideWorkspace", () => {
  it("accepts the root, existing and not-yet-created paths inside it", () => {
    expect(isInsideWorkspace(root, root)).toBe(true);
    expect(isInsideWorkspace(path.join(root, "src"), root)).toBe(true);
    expect(isInsideWorkspace(path.join(root, "src", "new", "file.ts"), root)).toBe(true);
  });
  it("rejects a sibling that only shares the name prefix", () => {
    expect(isInsideWorkspace(path.join(base, "repo-evil"), root)).toBe(false);
    expect(isInsideWorkspace(path.join(base, "repo-evil", "x"), root)).toBe(false);
  });
  it("rejects parent traversal, absolute elsewhere, NUL bytes and symlinks leading out", () => {
    expect(isInsideWorkspace(path.resolve(root, "../outside"), root)).toBe(false);
    expect(isInsideWorkspace("/etc/passwd", root)).toBe(false);
    expect(isInsideWorkspace(path.join(root, "a\0b"), root)).toBe(false);
    expect(isInsideWorkspace(path.join(root, "link"), root)).toBe(false);
    expect(isInsideWorkspace(path.join(root, "link", "new.txt"), root)).toBe(false);
  });
});

import { isSensitivePath } from "./workspace-path";
describe("isSensitivePath", () => {
  it("blocks secrets, keys and git/Viper internals but not ordinary or example files", () => {
    for (const p of [".env", ".env.local", "apps/core/.env.production", ".git/config", "a/.git/HEAD", ".viper/db/pro.db", "x/.ssh/id_rsa", "certs/site.pem", "k/private.key", "id_ed25519", "a\\.env"]) expect(isSensitivePath(p), p).toBe(true);
    for (const p of [".env.example", ".env.sample", "src/environment.ts", "README.md", "apps/ui/src/keyboard.ts", "docs/.github/workflows/ci.yml", "monkey.txt", ""]) expect(isSensitivePath(p), p).toBe(false);
  });
});
