import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

let root = "";
const write = (project: string, task: string, body: string) => {
  const dir = path.join(root, "projects", project, "tasks", task);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "PROGRESS.md"), body);
};
const local = { headers: { host: "localhost:3100" } };
const plans = async (query = "") => ((await (await GET(new Request(`http://localhost:3100/api/workspace/planner${query}`, local))).json()) as { plans: { id: string; status: string }[] }).plans;

describe("planner GET", () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-planner-"));
    fs.mkdirSync(path.join(root, ".git"));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    write("viper-pro", "t1", JSON.stringify({ goal: "Satu", status: "working", completed: ["a"], next: ["b"] }));
    write("viper-pro", "t2", "# Dua\n- [x] selesai\n- [ ] lanjut\n");
    write("other", "t3", JSON.stringify({ goal: "Lain", status: "done" }));
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

  it("finds plans when the root package is named <project>-monorepo", async () => {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "viper-pro-monorepo" }));
    expect((await plans()).map((p) => p.id).sort()).toEqual(["viper-pro/t1", "viper-pro/t2"]);
  });

  it("lists every project instead of nothing when the package name matches no project", async () => {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@acme/unrelated" }));
    expect((await plans()).map((p) => p.id).sort()).toEqual(["other/t3", "viper-pro/t1", "viper-pro/t2"]);
  });

  it("honours an explicit project or repo, even an unknown one (no plans yet)", async () => {
    expect((await plans("?project=other")).map((p) => p.id)).toEqual(["other/t3"]);
    expect((await plans("?repo=/some/path/viper-pro")).length).toBe(2);
    expect(await plans("?project=brand-new")).toEqual([]);
  });

  it("is refused for visitors that are not on this computer, and for writes from another origin", async () => {
    const remote = await GET(new Request("http://viper.example.com/api/workspace/planner", { headers: { host: "viper.example.com" } }));
    expect(remote.status).toBe(403);
    const { POST } = await import("./route");
    const foreign = await POST(new Request("http://localhost:3100/api/workspace/planner", { method: "POST", headers: { host: "localhost:3100", origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ project: "p", task: "t" }) }));
    expect(foreign.status).toBe(403);
    expect(fs.existsSync(path.join(root, "projects", "p"))).toBe(false); // nothing was written
  });

  it("reads both JSON and markdown-checklist progress files", async () => {
    const all = await plans("?project=viper-pro");
    expect(all.find((p) => p.id === "viper-pro/t1")?.status).toBe("working");
    expect(all.find((p) => p.id === "viper-pro/t2")?.status).toBe("planned");
  });
});
