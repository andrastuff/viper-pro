import { NextRequest } from "next/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as readFile, POST as writeFile } from "./files/route";
import { POST as runCommand } from "./terminal/route";
import { POST as diagnose } from "./diagnostics/route";
import { GET as readAttachment, POST as uploadAttachment } from "../attachment/route";
import { GET as viewDocument } from "../document-view/route";
import { GET as whatsappStatus, POST as whatsappAction } from "../integrations/whatsapp/route";
import { GET as gitStatus, POST as gitAction } from "../git/route";

let root = "";
const nextCall = (handler: (r: NextRequest) => Promise<Response>, method: string, url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  handler(new NextRequest(`http://localhost:3100${url}`, { method, headers: { host: "localhost:3100", "content-type": "application/json", ...headers }, ...(payload ? { body: JSON.stringify(payload) } : {}) }));
const call = (handler: (r: Request) => Promise<Response>, method: string, url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  handler(new Request(`http://localhost:3100${url}`, { method, headers: { host: "localhost:3100", "content-type": "application/json", ...headers }, ...(payload ? { body: JSON.stringify(payload) } : {}) }));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-guard-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, ".env"), "SECRET=top");
  fs.writeFileSync(path.join(root, "notes.md"), "hello");
  vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.stubEnv("STANDALONE_AUTH", "true");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

describe("workspace API routes require a session", () => {
  it("run no command, read no file and write no file without signing in", async () => {
    const run = await call(runCommand, "POST", "/api/workspace/terminal", { origin: "http://localhost:3100" }, { command: "touch pwned" });
    expect(run.status).toBe(401);
    expect(fs.existsSync(path.join(root, "pwned"))).toBe(false);
    expect((await call(readFile, "GET", "/api/workspace/files?path=notes.md")).status).toBe(401);
    const write = await call(writeFile, "POST", "/api/workspace/files", { origin: "http://localhost:3100" }, { path: "notes.md", content: "changed" });
    expect(write.status).toBe(401);
    expect(fs.readFileSync(path.join(root, "notes.md"), "utf8")).toBe("hello");
    expect((await call(diagnose, "POST", "/api/workspace/diagnostics", { origin: "http://localhost:3100" }, {})).status).toBe(401);
  });

  it("refuses a cross-site page even when the browser would attach a valid session", async () => {
    const run = await call(runCommand, "POST", "/api/workspace/terminal", { origin: "https://evil.example", cookie: "viper_session=good" }, { command: "touch pwned" });
    expect(run.status).toBe(403);
    expect(fs.existsSync(path.join(root, "pwned"))).toBe(false);
  });
});

describe("attachments and document previews", () => {
  it("need a real session in standalone mode (no unauthenticated uploads or previews)", async () => {
    const same = { origin: "http://localhost:3100" };
    expect((await nextCall(uploadAttachment, "POST", "/api/attachment", same, { name: "a.txt", data: "aGk=" })).status).toBe(401);
    expect((await nextCall(readAttachment, "GET", "/api/attachment?path=input/a.txt")).status).toBe(401);
    expect((await nextCall(viewDocument, "GET", "/api/document-view?path=output/a.pdf")).status).toBe(401);
    expect(fs.existsSync(path.join(root, "input"))).toBe(false); // nothing was written
  });
  it("hosted deployments without accounts are not affected", async () => {
    vi.stubEnv("STANDALONE_AUTH", "false");
    const res = await nextCall(readAttachment, "GET", "/api/attachment?path=input/a.txt", { cookie: "APP_TOKEN=t" });
    expect(res.status).not.toBe(401);
  });
});

describe("WhatsApp and git routes", () => {
  it("do not show the WhatsApp login QR, start processes, or run git for visitors without a verified session", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 }))); // core does not know the forged session
    expect((await call(whatsappStatus, "GET", "/api/integrations/whatsapp")).status).toBe(401);
    expect((await call(whatsappStatus, "GET", "/api/integrations/whatsapp", { cookie: "viper_session=forged" })).status).toBe(401);
    expect((await call(whatsappAction, "POST", "/api/integrations/whatsapp", { origin: "http://localhost:3100" }, { action: "start_qr" })).status).toBe(401);
    expect((await nextCall(gitStatus, "GET", "/api/git")).status).toBe(401);
    expect((await nextCall(gitAction, "POST", "/api/git", { origin: "http://localhost:3100" }, { action: "push" })).status).toBe(401);
    vi.unstubAllGlobals();
  });
  it("a cookie that merely exists is no longer enough for git", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    expect((await nextCall(gitStatus, "GET", "/api/git", { cookie: "viper_session=forged" })).status).toBe(401);
    vi.unstubAllGlobals();
  });
});

describe("with a valid session", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 }))));
  afterEach(() => vi.unstubAllGlobals());
  const session = { cookie: "viper_session=good", origin: "http://localhost:3100" };

  it("serves ordinary files but never secrets, keys or git internals (read or write)", async () => {
    expect((await call(readFile, "GET", "/api/workspace/files?path=notes.md", session)).status).toBe(200);
    for (const p of [".env", ".git/config"]) {
      const read = await call(readFile, "GET", `/api/workspace/files?path=${encodeURIComponent(p)}`, session);
      expect(read.status, p).toBe(403);
      expect(JSON.stringify(await read.json())).not.toContain("top");
    }
    const write = await call(writeFile, "POST", "/api/workspace/files", session, { path: ".env", content: "SECRET=changed" });
    expect(write.status).toBe(403);
    expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("SECRET=top");
  });
});
