import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import * as React from "react";
import { DelegationPicker } from "./DelegationPicker";
import { Composer } from "./Composer";
import { I18nProvider } from "@/lib/i18n";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, SendOptions } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { agentsApi } from "@/lib/agents/api";
import { updatePrefs } from "@/lib/prefs";
import { RunTokenBudgetSetting } from "@/components/settings/RunTokenBudgetSetting";

class MockDriver extends ChatStore implements ChatDriver {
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

describe("DelegationPicker (Sub-agent P3 Delegation Control)", () => {
  beforeEach(() => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    updatePrefs({ delegation: "auto", effort: "medium", tokenBudget: "auto" });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders Delegasi button when enabled on server and allows toggling to Mati", async () => {
    vi.spyOn(agentsApi, "profiles").mockResolvedValue({
      ok: true,
      data: { enabled: true, builtin: [], custom: [], tools: [] },
    });

    render(
      <I18nProvider>
        <DelegationPicker />
      </I18nProvider>
    );

    const button = await screen.findByRole("button", { name: /Delegasi: Otomatis/i });
    expect(button).toBeDefined();

    // Click to open menu
    fireEvent.click(button);

    // Find "Mati" menu item
    const offItem = await screen.findByText("Mati");
    fireEvent.click(offItem);

    // Now button should show "Delegasi: Mati"
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delegasi: Mati/i })).toBeDefined();
    });
  });

  it("hides DelegationPicker when server has sub-agents disabled", async () => {
    vi.spyOn(agentsApi, "profiles").mockResolvedValue({
      ok: true,
      data: { enabled: false, builtin: [], custom: [], tools: [] },
    });

    const { container } = render(
      <I18nProvider>
        <DelegationPicker />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(container.firstChild).toBeNull();
    });
  });

  it("submits message with delegation: off when mode is set to Mati", async () => {
    vi.spyOn(agentsApi, "profiles").mockResolvedValue({
      ok: true,
      data: { enabled: true, builtin: [], custom: [], tools: [] },
    });

    updatePrefs({ delegation: "off", effort: "medium" });
    const driver = new MockDriver();

    render(
      <ChatProvider driver={driver}>
        <I18nProvider>
          <Composer />
        </I18nProvider>
      </ChatProvider>
    );

    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Halo Viper tanpa sub-agent" } });

    const form = textarea.closest("form")!;
    fireEvent.submit(form);

    expect(driver.send).toHaveBeenCalledWith("Halo Viper tanpa sub-agent", {
      effort: "medium",
      tokenBudget: "auto",
      delegation: "off",
    });
  });

  it("submits the selected token budget independently from effort and delegation", async () => {
    vi.spyOn(agentsApi, "profiles").mockResolvedValue({
      ok: true,
      data: { enabled: true, builtin: [], custom: [], tools: [] },
    });

    updatePrefs({ delegation: "auto", effort: "high" });
    const driver = new MockDriver();

    render(
      <ChatProvider driver={driver}>
        <I18nProvider>
          <RunTokenBudgetSetting />
          <Composer />
        </I18nProvider>
      </ChatProvider>
    );

    const slider = screen.getByRole("slider", { name: "Anggaran token per run" });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/^Auto · maks\./);
    fireEvent.change(slider, { target: { value: "0" } });
    expect(slider.getAttribute("aria-valuetext")).toBe("2,5 jt");
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Halo Viper otomatis" } });

    const form = textarea.closest("form")!;
    fireEvent.submit(form);

    expect(driver.send).toHaveBeenCalledWith("Halo Viper otomatis", {
      effort: "high",
      tokenBudget: 2_500_000,
    });
  });
});
