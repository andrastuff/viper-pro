import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruneInputDirectory } from "./cleanup";

const temps: string[] = [];

afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("pruneInputDirectory", () => {
  it("removes expired files and enforces max count/bytes while preserving the new upload", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-input-prune-"));
    temps.push(dir);

    const now = Date.UTC(2026, 10, 26, 12, 0, 0);
    const oldFile = path.join(dir, "old.png");
    const olderExcess = path.join(dir, "mid1.png");
    const newerKept = path.join(dir, "mid2.png");
    const justUploaded = path.join(dir, "fresh.png");

    await fs.writeFile(oldFile, "olddata");
    await fs.writeFile(olderExcess, "123456");
    await fs.writeFile(newerKept, "789");
    await fs.writeFile(justUploaded, "new");

    await fs.utimes(oldFile, new Date(now - 10_000), new Date(now - 10_000));
    await fs.utimes(olderExcess, new Date(now - 2_000), new Date(now - 2_000));
    await fs.utimes(newerKept, new Date(now - 1_000), new Date(now - 1_000));
    await fs.utimes(justUploaded, new Date(now - 20_000), new Date(now - 20_000));

    const removed = await pruneInputDirectory(dir, now, "fresh.png", { maxAgeMs: 5_000, maxFiles: 1, maxBytes: 5 });
    expect(removed).toBe(2);

    const remaining = (await fs.readdir(dir)).sort();
    expect(remaining).toEqual(["fresh.png", "mid2.png"]);
  });
});
