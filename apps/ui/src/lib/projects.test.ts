import { beforeEach, describe, expect, it } from "vitest";
import { createProject, deleteProject, moveConversation, projectOf, sanitizeProjects, toggleProjectPinned } from "./projects";
import { buildTree } from "@/components/chat/HistoryList";

function snapshot() {
  return sanitizeProjects(JSON.parse(window.localStorage.getItem("viper.projects.v1") ?? "[]"));
}

describe("project folders", () => {
  beforeEach(() => window.localStorage.removeItem("viper.projects.v1"));

  it("creates, moves a chat in/out, pins and deletes without touching chats", () => {
    const a = createProject("FINANCE");
    const b = createProject("PERSONAL");
    moveConversation("c1", a);
    moveConversation("c1", b);
    let projects = snapshot();
    expect(projectOf(projects, "c1")?.id).toBe(b);
    expect(projects.find((p) => p.id === a)?.conversationIds).toEqual([]);
    toggleProjectPinned(b);
    expect(snapshot().find((p) => p.id === b)?.pinned).toBe(true);
    deleteProject(b);
    projects = snapshot();
    expect(projects.map((p) => p.name)).toEqual(["FINANCE"]);
    expect(projectOf(projects, "c1")).toBeUndefined();
  });

  it("sanitizes junk from storage", () => {
    expect(sanitizeProjects([{ id: "x" }, null, "junk", { id: "p", name: "Ok", conversationIds: ["a", 3] }]))
      .toEqual([{ id: "p", name: "Ok", pinned: false, collapsed: false, conversationIds: ["a"] }]);
  });

  it("buildTree: folder chats leave Recents, pinned keeps pin order, search hides empty folders", () => {
    const chats = [
      { id: "a", title: "Laporan", updatedAt: 1 }, { id: "b", title: "Kas", updatedAt: 3 }, { id: "c", title: "Pajak", updatedAt: 2 },
    ];
    const projects = [
      { id: "p1", name: "FIN", pinned: true, collapsed: false, conversationIds: ["a"] },
      { id: "p2", name: "X", pinned: false, collapsed: false, conversationIds: [] },
    ];
    const tree = buildTree(chats, ["c"], projects, false);
    expect(tree.pinnedProjects.map((p) => p.id)).toEqual(["p1"]);
    expect(tree.chatsOf(projects[0]).map((c) => c.id)).toEqual(["a"]);
    expect(tree.pinnedChats.map((c) => c.id)).toEqual(["c"]);
    expect(tree.recents.map((c) => c.id)).toEqual(["b"]);
    const searched = buildTree(chats.filter((c) => c.title === "Kas"), [], projects, true);
    expect(searched.pinnedProjects).toEqual([]);
    expect(searched.otherProjects).toEqual([]);
  });
});
