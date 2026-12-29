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
      text: "Pekerjaan dihentikan karena mencapai batas langkah. Ketik **lanjut** untuk melanjutkan.",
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

  it("shows a historical token budget without offering to resume", () => {
    const driver = new MockDriver();
    const message: ChatMessage = {
      id: "old-token-stop", role: "assistant", createdAt: Date.now(), streaming: false, tools: [],
      text: "Pekerjaan dihentikan karena mencapai batas token. Ketik **lanjut** untuk melanjutkan.",
    };
    mountWithDriver(driver, <MessageItem message={message} />);
    expect(screen.getByText("Anggaran token run tercapai")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Lanjutkan" })).toBeNull();
    expect(driver.send).not.toHaveBeenCalled();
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

  it("hides superseded context notices, keeps partial answers, and renders the latest notice outside the assistant row", () => {
    const driver = new MockDriver();
    const notice: ChatMessage = {
      id: "context-1", role: "assistant", createdAt: 1000, streaming: false, tools: [],
      text: "Pekerjaan dihentikan karena mencapai batas ukuran konteks. Ketik **lanjut** untuk melanjutkan.",
    };
    const withProgress = { ...notice, id: "context-2", text: `Draf laporan tersimpan.\n\n${notice.text}` };
    const latest = { ...notice, id: "context-3" };
    driver.patch({ messages: [notice, withProgress, latest] });
    const { container } = mountWithDriver(driver, <>
      <MessageItem message={notice} />
      <MessageItem message={withProgress} />
      <MessageItem message={latest} />
    </>);
    expect(container.children).toHaveLength(2);
    expect(screen.getByText("Draf laporan tersimpan.")).toBeDefined();
    expect(screen.getByRole("status")).toBe(container.lastElementChild);
    expect(screen.getAllByText("Permintaan terlalu besar")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Lanjutkan" })).toBeNull();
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
  it.each([false, true])("renders assistant text without a brand avatar (compact=%s)", compact => {
    const message: ChatMessage = {
      id: "reply", role: "assistant", text: "Hasil pemeriksaan", tools: [], streaming: false, createdAt: 1,
    };
    const { container } = mountWithDriver(new MockDriver(), <MessageItem message={message} compact={compact} />);
    expect(screen.getByText(message.text)).toBeTruthy();
    expect(container.querySelector('svg[viewBox="0 0 100 100"]')).toBeNull();
    expect(container.querySelector("button")).toBeTruthy();
  });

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
