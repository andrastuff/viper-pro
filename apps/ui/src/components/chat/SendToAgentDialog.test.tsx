import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import * as React from "react";
import { SendToAgentDialog } from "./SendToAgentDialog";
import { MessageItem } from "./MessageItem";
import { I18nProvider } from "@/lib/i18n";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, ChatMessage } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { permanentAgentsApi } from "@/lib/agents/api";
import { OPEN_SETTINGS_EVENT } from "@/lib/settings/navigation";

class MockDriver extends ChatStore implements ChatDriver {
  send = vi.fn(async () => undefined);
  renameConversation = vi.fn(async () => undefined);
  retry = vi.fn(async () => undefined);
  decideApproval = vi.fn(async () => undefined);
  answerInput = vi.fn(async () => undefined);
  steer = vi.fn(async () => undefined);
  removeQueued = vi.fn();
  stop = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined);
  reset = vi.fn(() => this.replace(EMPTY_CHAT));
  listConversations = vi.fn(async () => []);
  deleteConversation = vi.fn(async () => undefined);
  clearAllConversations = vi.fn(async () => undefined);
}

describe("SendToAgentDialog (Multi-agent P4 Chat Action)", () => {
  beforeEach(() => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders empty state when no persistent agents exist and opens settings", async () => {
    vi.spyOn(permanentAgentsApi, "list").mockResolvedValue({
      ok: true,
      data: { agents: [] },
    });

    const openSettingsSpy = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, openSettingsSpy);

    const onClose = vi.fn();
    render(
      <I18nProvider>
        <SendToAgentDialog open onClose={onClose} initialPrompt="Draf laporan ringkasan" />
      </I18nProvider>
    );

    const emptyText = await screen.findByText(/Belum ada agen permanen/i);
    expect(emptyText).toBeDefined();

    const openSettingsBtn = screen.getByRole("button", { name: /Buka Pengaturan Agen/i });
    fireEvent.click(openSettingsBtn);

    expect(onClose).toHaveBeenCalled();
    expect(openSettingsSpy).toHaveBeenCalled();

    window.removeEventListener(OPEN_SETTINGS_EVENT, openSettingsSpy);
  });

  it("sends task successfully when agent is selected", async () => {
    const mockAgent = {
      id: "agent-reviewer",
      name: "Reviewer Pro",
      instructions: "Tinjau kode dan arsitektur",
      revision: 1,
    };

    vi.spyOn(permanentAgentsApi, "list").mockResolvedValue({
      ok: true,
      data: { agents: [mockAgent] },
    });

    const sendSpy = vi.spyOn(permanentAgentsApi, "send").mockResolvedValue({
      ok: true,
      data: {
        id: "task-1",
        agentId: "agent-reviewer",
        status: "queued",
        dueAt: "",
        title: "Tinjau kode",
        sourceId: null,
        runId: null,
      },
    });

    render(
      <I18nProvider>
        <SendToAgentDialog open onClose={() => undefined} initialPrompt="Tolong tinjau file ini" />
      </I18nProvider>
    );

    const select = await screen.findByRole("combobox");
    expect(select).toBeDefined();
    expect(screen.getByText("Reviewer Pro")).toBeDefined();

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Tolong tinjau file ini");

    const submitBtn = screen.getByRole("button", { name: /Kirim tugas/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith("agent-reviewer", expect.objectContaining({
        prompt: "Tolong tinjau file ini",
      }));
    });

    const successMsg = await screen.findByText(/Tugas berhasil dikirim ke Reviewer Pro/i);
    expect(successMsg).toBeDefined();
  });

  it("renders Kirim ke agen button on assistant messages and opens dialog", async () => {
    vi.spyOn(permanentAgentsApi, "list").mockResolvedValue({
      ok: true,
      data: { agents: [] },
    });

    const driver = new MockDriver();
    const assistantMessage: ChatMessage = {
      id: "msg-1",
      role: "assistant",
      text: "Berikut adalah hasil analisis arsitektur...",
      createdAt: 1000,
      streaming: false,
      tools: [],
    };

    render(
      <ChatProvider driver={driver}>
        <I18nProvider>
          <MessageItem message={assistantMessage} />
        </I18nProvider>
      </ChatProvider>
    );

    const sendToAgentBtn = screen.getByRole("button", { name: /Kirim ke agen/i });
    expect(sendToAgentBtn).toBeDefined();

    fireEvent.click(sendToAgentBtn);

    const dialogHeading = await screen.findByRole("heading", { name: "Kirim ke Agen Permanen" });
    expect(dialogHeading).toBeDefined();
  });
});
