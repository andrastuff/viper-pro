import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Fastify from "fastify";
import { SkillLoader } from "../src/skills/loader.ts";
import { registerGitHubSkillRoutes } from "../src/skills/github-route.ts";
import { findSkills } from "../src/skills/recommend.ts";

const base = "/api/v1/skills/github";
const url = "https://github.com/example/skills.git";
const commit = "a".repeat(40);
const folder = "skills/ocean-ledger";
const markdown = "---\nname: ocean-ledger\ndescription: Reconcile maritime shipping invoices\n---\nRead the shipment invoice.";

function fixture() {
  const blobs = new Map();
  const tree = Object.entries({ [`${folder}/SKILL.md`]: Buffer.from(markdown), [`${folder}/references/signature.bin`]: Buffer.from([0, 128, 255]) })
    .map(([file, bytes]) => {
      const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
      blobs.set(sha, { encoding: "base64", content: bytes.toString("base64"), size: bytes.length });
      return { path: file, sha, type: "blob", mode: "100644", size: bytes.length };
    });
  const calls = [];
  const fetcher = async (endpoint, options) => {
    const target = new URL(endpoint);
    assert.equal(target.origin, "https://api.github.com");
    assert.equal(options.redirect, "error");
    calls.push(target.pathname);
    if (target.pathname.endsWith("/commits/HEAD")) return Response.json({ sha: commit });
    if (target.pathname.endsWith(`/git/trees/${commit}`)) return Response.json({ truncated: false, tree });
    const blob = blobs.get(target.pathname.split("/").at(-1));
    return blob ? Response.json(blob) : new Response(null, { status: 404 });
  };
  return { fetcher, calls, tree, blobs };
}

test("GitHub preview pins a commit and install preserves assets, refreshes discovery and rejects replacement", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-github-skill-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = Fastify();
  t.after(() => app.close());
  const loader = new SkillLoader(root);
  const liveLoader = new SkillLoader(root);
  assert.equal((await liveLoader.catalog()).size, 0);
  const remote = fixture();
  registerGitHubSkillRoutes(app, { loader, authenticate: async token => token ? { actorId: token } : undefined,
    authorize: async identity => identity.actorId === "operator", reserved: new Set(), fetcher: remote.fetcher,
    onChanged: async () => { liveLoader.invalidateDiscovery(); } });
  const request = (kind, payload, token = "operator") => app.inject({ method: "POST", url: `${base}/${kind}`,
    headers: token ? { authorization: `Bearer ${token}` } : {}, payload });
  assert.equal((await request("preview", { url }, "")).statusCode, 401);
  assert.equal((await request("preview", { url }, "member")).statusCode, 403);
  assert.equal((await request("preview", { url: "https://github.com.example/repo/skills" })).statusCode, 400);
  assert.equal(remote.calls.length, 0);
  const preview = (await request("preview", { url })).json();
  assert.deepEqual(preview.directories, [folder]);
  assert.equal(preview.commit, commit);
  assert.equal((await loader.catalog()).size, 0);

  const source = { url: preview.url, commit, directory: folder };
  const result = await request("install", source);
  assert.equal(result.statusCode, 201, result.body);
  const installed = await liveLoader.loadSelected("ocean-ledger");
  assert.equal(result.json().skill.revision, installed.revision);
  assert.equal(findSkills(await liveLoader.catalog(), "maritime shipping invoices")[0].name, "ocean-ledger");
  assert.deepEqual(await fs.readFile(path.join(root, "ocean-ledger/references/signature.bin")), Buffer.from([0, 128, 255]));
  assert.equal((await request("install", source)).statusCode, 400);
  assert.deepEqual(await fs.readdir(root), ["ocean-ledger"]);
  assert.equal(remote.calls.filter(endpoint => endpoint.endsWith("/commits/HEAD")).length, 1);
});

test("GitHub import rejects unsupported entries and validates the pinned blob bytes", async () => {
  const { readGitHubSkill } = await import("../src/skills/github.ts");
  const source = { url, commit, directory: folder };
  const linked = fixture();
  linked.tree[1].mode = "120000";
  await assert.rejects(readGitHubSkill(source, linked.fetcher), /symlink/);
  const corrupt = fixture();
  corrupt.blobs.get(corrupt.tree[1].sha).content = "AAAA";
  await assert.rejects(readGitHubSkill(source, corrupt.fetcher), /does not match/);
});
