import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/chat/use-chat", () => ({ useChat: () => ({ driver: { send: vi.fn() } }) }));
vi.mock("./Sidebar", () => ({
  IconButton: ({ label, onClick, children }: { label: string; onClick?: () => void; children?: React.ReactNode }) => <button type="button" aria-label={label} onClick={onClick}>{children}</button>,
}));

import { SidebarPlannerPanel, changedPaths, statusAfterToggle, type PlanItem } from "./SidebarPlannerPanel";

const plan = (task: string, status: PlanItem["status"], extra: Partial<PlanItem> = {}): PlanItem =>
  ({ id: `viper-pro/${task}`, project: "viper-pro", task, goal: `Tujuan ${task}`, status, completed: [], next: ["langkah satu"], blockers: [], ...extra });

let posts: PlanItem[] = []; let gets = 0; let saveOk = true; let listed: PlanItem[] = [];
beforeEach(() => {
  posts = []; gets = 0; saveOk = true; listed = [plan("alpha", "working"), plan("beta", "planned"), plan("gamma", "done", { next: [], completed: ["x"] })];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/workspace/planner") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as PlanItem; posts.push(body);
      if (!saveOk) return new Response("{}", { status: 500 });
      if (!listed.some((p) => p.id === body.id)) listed = [body, ...listed];
      return Response.json({ ok: true });
    }
    if (String(url).startsWith("/api/git")) return Response.json({ changes: [{ path: "apps/ui/src/a.tsx", status: "M", additions: 1, deletions: 0 }, { path: "README.md", status: "M", additions: 2, deletions: 1 }] });
    if (String(url).startsWith("/api/workspace/planner")) { gets++; return Response.json({ ok: true, plans: listed }); }
    return Response.json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("changedPaths", () => {
  it("reads each change's path and ignores malformed answers", () => {
    expect(changedPaths({ changes: [{ path: "a/b.ts" }, { path: "" }, { file: "old-shape.ts" }, null, { path: 5 }] })).toEqual(["a/b.ts"]);
    expect(changedPaths({})).toEqual([]);
    expect(changedPaths(null)).toEqual([]);
    expect(changedPaths({ changes: "nope" })).toEqual([]);
  });
});

describe("statusAfterToggle", () => {
  it("finishes, reopens and starts plans correctly", () => {
    expect(statusAfterToggle("working", 0, 3)).toBe("done");
    expect(statusAfterToggle("done", 1, 2)).toBe("working");
    expect(statusAfterToggle("planned", 2, 1)).toBe("working");
    expect(statusAfterToggle("blocked", 2, 1)).toBe("blocked");
    expect(statusAfterToggle("planned", 0, 0)).toBe("working");
  });
});

describe("SidebarPlannerPanel", () => {
  it("lists plans and does not reload when a plan is selected", async () => {
    render(<SidebarPlannerPanel enabled />);
    expect((await screen.findAllByText("Tujuan beta")).length).toBeGreaterThan(0);
    const before = gets;
    fireEvent.click(screen.getAllByText("Tujuan beta")[0]!);
    fireEvent.click(screen.getAllByText("Tujuan gamma")[0]!);
    await new Promise((r) => setTimeout(r, 50));
    expect(gets).toBe(before);
  });

  it("names each changed file, and the Review button opens that exact file", async () => {
    const opened: string[] = [];
    window.addEventListener("viper:open-diff-review", (e) => opened.push((e as CustomEvent<{ path: string }>).detail.path));
    render(<SidebarPlannerPanel enabled />);
    expect(await screen.findByText("a.tsx")).toBeTruthy();
    expect(screen.getByText("README.md")).toBeTruthy();
    expect(screen.getByText("apps/ui/src")).toBeTruthy();
    fireEvent.click(screen.getByText("a.tsx"));
    expect(opened).toEqual(["apps/ui/src/a.tsx"]);
  });

  it("filters by status and offers a Blocked tab only when a plan is blocked", async () => {
    listed = [...listed, plan("delta", "blocked")];
    render(<SidebarPlannerPanel enabled />);
    await screen.findAllByText("Tujuan delta");
    expect(screen.getByText("4/4")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Terblokir|Blocked/ }));
    expect(screen.getByText("1/4")).toBeTruthy();
    expect(screen.getAllByText("Tujuan delta").length).toBeGreaterThan(0);
    cleanup(); listed = [plan("alpha", "working")];
    render(<SidebarPlannerPanel enabled />);
    await screen.findAllByText("Tujuan alpha");
    expect(screen.queryByRole("button", { name: /Terblokir|Blocked/ })).toBeNull();
  });

  it("a new plan is saved under the server's id format and stays selected after a refresh", async () => {
    render(<SidebarPlannerPanel enabled />);
    await screen.findAllByText("Tujuan alpha");
    fireEvent.click(screen.getByLabelText(/Rencana Baru|New Plan/));
    const [slug, goal] = screen.getAllByRole("textbox").filter((el) => !(el as HTMLInputElement).placeholder?.toLowerCase().includes("filter"));
    fireEvent.change(slug!, { target: { value: "Fitur Baru" } }); fireEvent.change(goal!, { target: { value: "Bangun fitur baru" } });
    fireEvent.submit(slug!.closest("form")!);
    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0]).toMatchObject({ id: "viper-pro/fitur-baru", project: "viper-pro", task: "fitur-baru" });
    fireEvent.click(screen.getByLabelText(/Segarkan|Refresh/));
    await waitFor(() => expect(gets).toBeGreaterThan(1));
    expect(await screen.findAllByText("Bangun fitur baru")).not.toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("undoes a change and says so when saving fails", async () => {
    saveOk = false;
    render(<SidebarPlannerPanel enabled />);
    await screen.findAllByText("Tujuan alpha");
    fireEvent.click(await screen.findByRole("button", { name: /Tandai selesai: langkah satu|Mark done: langkah satu/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/gagal disimpan|Could not save/);
    expect(posts.length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Tandai selesai: langkah satu|Mark done: langkah satu/ })).toBeTruthy(); // change was undone
  });
});
