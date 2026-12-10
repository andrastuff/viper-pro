import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import * as React from "react";
import { ApprovalCard } from "./ApprovalCard";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import { I18nProvider } from "@/lib/i18n";
import type { ChatDriver, ChatState } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";

afterEach(() => {
  cleanup();
});

class MockDriver extends ChatStore implements ChatDriver {
  patch(patch: Partial<ChatState>) {
    this.set(patch);
  }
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

function mount(driver: MockDriver) {
  return render(
    <ChatProvider driver={driver}>
      <I18nProvider>
        <ApprovalCard />
      </I18nProvider>
    </ChatProvider>
  );
}

describe("ApprovalCard UI", () => {
  it("renders generic approval for standard write tools", () => {
    const driver = new MockDriver();
    driver.patch({
      approval: {
        approvalId: "appr-1",
        toolName: "os_shell_exec",
        toolTitle: "os_shell_exec",
        summary: "Jalankan perintah sistem",
        arguments: { command: "npm install" },
        expiresAt: null,
      },
    });

    mount(driver);
    expect(screen.getByText("Jalankan perintah sistem")).toBeDefined();
    expect(screen.getByText("command")).toBeDefined();
    expect(screen.getByText("npm install")).toBeDefined();
  });

  it("renders specialized SkillProposalApproval when toolName is skill_propose", () => {
    const driver = new MockDriver();
    driver.patch({
      approval: {
        approvalId: "appr-2",
        toolName: "skill_propose",
        toolTitle: "skill_propose",
        summary: "Usulkan skill baru",
        arguments: {
          name: "nginx-log-parser",
          description: "Parser otomatis untuk log akses Nginx",
          instructions: "1. Baca log\n2. Hitung status 5xx",
          explanation: "Membantu mempercepat audit server harian.",
          tags: ["nginx", "audit"],
          scripts: { "scripts/parser.js": "console.log('parsed');" },
        },
        expiresAt: null,
      },
    });

    mount(driver);
    expect(screen.getByText("Autonomous Toolmaker")).toBeDefined();
    expect(screen.getByText("nginx-log-parser")).toBeDefined();
    expect(screen.getByText("Parser otomatis untuk log akses Nginx")).toBeDefined();
    expect(screen.getByText(/Membantu mempercepat audit server harian/)).toBeDefined();

    // Click accept
    const acceptBtn = screen.getByRole("button", { name: /Pasang ke Katalog Skill/ });
    fireEvent.click(acceptBtn);
    expect(driver.decideApproval).toHaveBeenCalledWith("accept");
  });

  it("triggers always allow and approves when Selalu Izinkan is clicked", async () => {
    const driver = new MockDriver();
    driver.patch({
      approval: {
        approvalId: "appr-3",
        toolName: "os_shell_exec",
        toolTitle: "os_shell_exec",
        summary: "Jalankan perintah shell",
        arguments: { command: "ls -la" },
        expiresAt: null,
      },
    });

    mount(driver);
    const alwaysAllowBtn = screen.getByRole("button", { name: /Selalu Izinkan/ });
    expect(alwaysAllowBtn).toBeDefined();
    fireEvent.click(alwaysAllowBtn);
    await waitFor(() => expect(driver.decideApproval).toHaveBeenCalledWith("accept"));
  });
});
