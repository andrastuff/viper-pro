import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { SubAgentActivity } from "./SubAgentActivity";

const hooks = vi.hoisted(() => ({ useAgentActivity: vi.fn(), useChat: vi.fn() }));
vi.mock("@/lib/chat/use-chat", () => hooks);
afterEach(cleanup);
const message: ChatMessage = { id: "m1", role: "assistant", text: "", streaming: true, createdAt: 0,
  tools: [{ id: "t1", name: "agent_spawn", title: "spawn", status: "succeeded", resultData: { agent: { id: "child", key: "audit", profile: "explorer", status: "queued" } } }] };
describe("sub-agent activity panel", () => {
  it("shows a connecting card before the first response arrives", () => {
    hooks.useChat.mockReturnValue({ state: { status: "running" } });
    hooks.useAgentActivity.mockReturnValue(undefined);
    render(<I18nProvider><SubAgentActivity message={message} /></I18nProvider>);
    expect(screen.getByText("Menghubungkan pemantauan")).toBeDefined();
  });
  it("shows latest observed status, tool history and monitoring failure separately", () => {
    hooks.useChat.mockReturnValue({ state: { status: "running" } });
    hooks.useAgentActivity.mockReturnValue({ connected: false, activity: { status: "running", sequence: 1, updatedAt: 1000,
      history: [{ id: "e1", kind: "tool.started", tool: "os_info", at: 1000 }] } });
    render(<I18nProvider><SubAgentActivity message={message} /></I18nProvider>);
    expect(screen.getByText("audit")).toBeDefined();
    expect(screen.getByText("Bekerja")).toBeDefined();
    expect(screen.getByText("Pemantauan terputus; mencoba lagi")).toBeDefined();
    expect(screen.queryByText("Gagal")).toBeNull();
    expect(screen.getAllByText(/os_info/)).toHaveLength(2);
    expect(hooks.useAgentActivity).toHaveBeenCalledWith("child", true);
  });
  it("does not attach live monitoring to old messages while a different answer runs", () => {
    hooks.useChat.mockReturnValue({ state: { status: "running" } });
    hooks.useAgentActivity.mockReturnValue(undefined);
    const { container } = render(<I18nProvider><SubAgentActivity message={{ ...message, streaming: false }} /></I18nProvider>);
    expect(hooks.useAgentActivity).toHaveBeenLastCalledWith("child", false);
    expect(container.querySelector("details")).toBeNull();
  });
});
