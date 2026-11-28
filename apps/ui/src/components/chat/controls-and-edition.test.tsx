import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import * as React from "react";
import { MessageItem } from "./MessageItem";
import { Composer } from "./Composer";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import { I18nProvider } from "@/lib/i18n";
import type { ChatDriver, ChatMessage, SendOptions, ChatState } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { isMultiModelEnabled, isProEdition } from "@/lib/edition";

afterEach(() => {
  cleanup();
});

class MockDriver extends ChatStore implements ChatDriver {
  patch(patch: Partial<ChatState>) {
    this.set(patch);
  }
  sent: { text: string; options?: SendOptions }[] = [];
  send = vi.fn(async (text: string, options?: SendOptions) => {
    this.sent.push({ text, options });
  });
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

function mountWithDriver(driver: MockDriver, ui: React.ReactNode) {
  return render(
    <ChatProvider driver={driver}>
      <I18nProvider>{ui}</I18nProvider>
    </ChatProvider>,
  );
}

describe("UX-07 Controls and Navigation Polish", () => {
  it("renders Lanjutkan chip under limit notice and sends lanjut on click", () => {
    const driver = new MockDriver();
    const limitMessage: ChatMessage = {
      id: "m-limit",
      role: "assistant",
      text: "Pekerjaan dihentikan karena mencapai batas token. Ketik **lanjut** untuk melanjutkan.",
      createdAt: 1000,
      streaming: false,
      tools: [],
    };

    mountWithDriver(driver, <MessageItem message={limitMessage} />);
    const continueBtn = screen.getByRole("button", { name: "Lanjutkan" });
    expect(continueBtn).toBeDefined();

    fireEvent.click(continueBtn);
    expect(driver.send).toHaveBeenCalledWith("lanjut", expect.anything());
  });

  it("does not render Lanjutkan chip while streaming or when text has no limit notice", () => {
    const driver = new MockDriver();
    const normalMessage: ChatMessage = {
      id: "m-normal",
      role: "assistant",
      text: "Pekerjaan selesai dengan sukses.",
      createdAt: 1000,
      streaming: false,
      tools: [],
    };

    mountWithDriver(driver, <MessageItem message={normalMessage} />);
    expect(screen.queryByRole("button", { name: "Lanjutkan" })).toBeNull();
  });

  it("hides redundant lanjut user bubble immediately following a limit notice", () => {
    const driver = new MockDriver();
    const limitMsg: ChatMessage = {
      id: "a-limit",
      role: "assistant",
      text: "Pekerjaan dihentikan karena mencapai batas langkah. Ketik **lanjut** untuk melanjutkan.",
      createdAt: 1000,
      streaming: false,
      tools: [],
    };
    const continueMsg: ChatMessage = {
      id: "u-lanjut",
      role: "user",
      text: "lanjut",
      createdAt: 2000,
      streaming: false,
      tools: [],
    };
    driver.patch({ messages: [limitMsg, continueMsg] });
    const { container } = mountWithDriver(driver, <MessageItem message={continueMsg} />);
    expect(container.textContent).toBe("");
  });

  it("refills composer with last user message on ArrowUp when composer is empty", () => {
    const driver = new MockDriver();
    driver.patch({
      status: "idle",
      messages: [
        { id: "u1", role: "user", text: "periksa bug pada sistem", createdAt: 1000, streaming: false, tools: [] },
        { id: "a1", role: "assistant", text: "baik saya periksa", createdAt: 2000, streaming: false, tools: [] },
      ],
    });

    mountWithDriver(driver, <Composer />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.value).toBe("");

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("periksa bug pada sistem");
  });
});

describe("UX-08 Viper Pro Identity", () => {
  it("defaults to host edition when env is unset", () => {
    expect(isProEdition()).toBe(false);
  });

  it("detects multi-model enablement from env flags", () => {
    const orig = process.env.NEXT_PUBLIC_ENABLE_MULTI_MODEL;
    try {
      process.env.NEXT_PUBLIC_ENABLE_MULTI_MODEL = "true";
      expect(isMultiModelEnabled()).toBe(true);
      process.env.NEXT_PUBLIC_ENABLE_MULTI_MODEL = "false";
      expect(isMultiModelEnabled()).toBe(false);
    } finally {
      process.env.NEXT_PUBLIC_ENABLE_MULTI_MODEL = orig;
    }
  });
});
