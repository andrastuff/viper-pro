import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalModePicker } from "@/components/chat/ApprovalModePicker";
import { I18nProvider } from "@/lib/i18n";
import { isAlwaysAllowEnabled, updatePrefs } from "@/lib/prefs";
import { handleApprovalRequest } from "@/lib/chat/http-driver-run";
import { ApprovalQueue } from "@/lib/chat/pending-approvals";
import type { ApprovalView } from "@/lib/viper/types";
import { refreshApprovalMode, setApprovalMode, automaticApproval } from "./approval-mode";

describe("shared approval preference", () => {
  beforeEach(() => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    document.cookie = "viper_signed_in=1; path=/";
    updatePrefs({ approvalMode: "ask", locale: "id" });
  });

  afterEach(() => {
    document.cookie = "viper_signed_in=; path=/; max-age=0";
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("saves the composer choice in the authenticated account before enabling it locally", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ mode: "always_allow", configured: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<I18nProvider><ApprovalModePicker /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Ketat/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Akses Penuh/i }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.stringContaining("/api/pro/account/approval-mode"),
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ mode: "always_allow" }),
        headers: expect.objectContaining({ Authorization: "Bearer session" }) })));
    await waitFor(() => expect(isAlwaysAllowEnabled()).toBe(true));
  });

  it("does not automatically approve from a stale browser preference after the account switches to Ask", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ mode: "ask", configured: true })));
    updatePrefs({ approvalMode: "always_allow" });
    const view = { approvalId: "a", revision: 1, status: "pending", arguments: {}, expiresAt: Date.now() + 60_000,
      proposal: { runId: "run", toolCallId: "tool", tool: { name: "fixture", connectionId: "c", serverId: "s", definitionVersion: "1" },
        argumentsDigest: "fixture" } } as ApprovalView;
    const set = vi.fn(), decide = vi.fn();
    await act(async () => handleApprovalRequest(view, new ApprovalQueue(), set, vi.fn(), decide));
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ approval: expect.objectContaining({ approvalId: "a" }) }));
    expect(decide).not.toHaveBeenCalled();
  });

  it("imports the existing browser opt-in only if the account does not already have a choice", async () => {
    updatePrefs({ approvalMode: "always_allow" });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ mode: "ask", configured: false }))
      .mockResolvedValueOnce(Response.json({ mode: "always_allow", configured: true }))
      .mockResolvedValueOnce(Response.json({ mode: "ask", configured: true }));
    vi.stubGlobal("fetch", fetcher);
    await refreshApprovalMode();
    expect(fetcher.mock.calls[1]?.[1].body).toBe(JSON.stringify({ mode: "always_allow", initialize: true }));
    expect(isAlwaysAllowEnabled()).toBe(true);
    await refreshApprovalMode();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(isAlwaysAllowEnabled()).toBe(false);
  });

  it("never enables automatic approval locally when saving the account choice fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: "UNAVAILABLE" } }, { status: 503 })));
    await setApprovalMode("always_allow");
    expect(isAlwaysAllowEnabled()).toBe(false);
  });
});

describe("Standard mode", () => {
  afterEach(() => { document.cookie = "viper_signed_in=; path=/; max-age=0"; vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("approves only what core says is safe, and keeps the card when the check fails", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    document.cookie = "viper_signed_in=1; path=/";
    updatePrefs({ approvalMode: "ask_risky" });
    const view = { arguments: { command: "ls" }, proposal: { tool: { name: "os_shell_exec" } } } as never;
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ auto: true })).mockResolvedValueOnce(Response.json({ auto: false }))
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);
    await expect(automaticApproval(view)).resolves.toBe(true);
    await expect(automaticApproval(view)).resolves.toBe(false);
    await expect(automaticApproval(view)).resolves.toBe(false);
    expect(fetcher.mock.calls[0]![0]).toContain("/approval-mode/check");
  });
});
