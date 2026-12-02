import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readImage } from "../src/browser/image-view.ts";
import { screenshotImage } from "../src/server/image-result.ts";
import { permittedOsTool } from "../src/workspace/access.ts";
import { OS_REGISTRY, dispatchOsTool } from "../src/tools/os/registry/index.ts";

// 1x1 red PNG and a 40x20 SVG keep the fixture dependency-free.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0a9687"/></svg>`;

async function workspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-image-read-"));
  await fs.mkdir(path.join(root, "output"), { recursive: true });
  await fs.writeFile(path.join(root, "output", "dot.png"), PNG);
  await fs.writeFile(path.join(root, "output", "card.svg"), SVG);
  await fs.writeFile(path.join(root, "output", "notes.txt"), "not an image");
  return root;
}

test("os_image_read is registered, read-only and permitted for normal users", () => {
  const tool = OS_REGISTRY.find(candidate => candidate.name === "os_image_read");
  assert.ok(tool);
  assert.equal(tool.readOnly, true);
  assert.equal(permittedOsTool("os_image_read", false), true);
  assert.throws(() => tool.schema.parse({ path: "a.png", extra: 1 }));
  assert.doesNotThrow(() => tool.schema.parse({ paths: ["a.png", "b.png"], columns: 2 }));
});

test("readImage returns metadata and an attachable JPEG preview", async () => {
  const root = await workspace();
  try {
    const result = await readImage({ path: "output/dot.png", workspaceRoot: root });
    assert.equal(result.width, 1);
    assert.equal(result.height, 1);
    assert.equal(result.mime, "image/png");
    assert.match(result.preview, /^output\/\.viper-preview\/.+\.preview\.jpg$/);
    const attached = await screenshotImage("os_image_read", result, root);
    assert.equal(attached.blocks.length, 1);
    assert.equal(attached.blocks[0].mimeType, "image/jpeg");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("readImage renders SVG, clamps crop and downscales to maxEdge", async () => {
  const root = await workspace();
  try {
    const full = await readImage({ path: "output/card.svg", workspaceRoot: root });
    assert.deepEqual([full.width, full.height, full.previewWidth, full.previewHeight], [40, 20, 40, 20]);
    const cropped = await readImage({ path: "output/card.svg", crop: { x: 30, y: 10, width: 100, height: 100 }, workspaceRoot: root });
    assert.deepEqual(cropped.crop, { x: 30, y: 10, width: 10, height: 10 });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("readImage builds a single labeled JPEG montage from multiple images", async () => {
  const root = await workspace();
  try {
    const result = await readImage({ paths: ["output/dot.png", "output/card.svg", "output/dot.png", "output/card.svg"], workspaceRoot: root });
    assert.equal(result.mode, "montage");
    assert.deepEqual([result.columns, result.rows, result.tiles.length], [2, 2, 4]);
    assert.deepEqual(result.paths, ["output/dot.png", "output/card.svg", "output/dot.png", "output/card.svg"]);
    assert.match(result.preview, /^output\/\.viper-preview\/.+\.preview\.jpg$/);
    const attached = await screenshotImage("os_image_read", result, root);
    assert.equal(attached.blocks.length, 1);
    assert.equal(attached.blocks[0].mimeType, "image/jpeg");
    const dispatched = await dispatchOsTool("os_image_read", { paths: ["output/dot.png", "output/card.svg"] }, { workspaceRoot: root });
    assert.equal(dispatched.mode, "montage");
    assert.equal(dispatched.tiles.length, 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("readImage rejects non-images, invalid montage combinations and paths outside the workspace", async () => {
  const root = await workspace();
  try {
    await assert.rejects(readImage({ path: "output/notes.txt", workspaceRoot: root }), /Unsupported image type/);
    await assert.rejects(readImage({ path: "../outside.png", workspaceRoot: root }));
    await assert.rejects(readImage({ path: "output/missing.png", workspaceRoot: root }));
    await assert.rejects(readImage({ path: "output/dot.png", paths: ["output/dot.png", "output/card.svg"], workspaceRoot: root }), /not both/);
    await assert.rejects(readImage({ paths: ["output/dot.png"], workspaceRoot: root }), /between 2 and 9/);
    await assert.rejects(readImage({ paths: ["output/dot.png", "../outside.png"], workspaceRoot: root }));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
