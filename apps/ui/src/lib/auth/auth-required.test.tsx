import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import { EMPTY_CHAT, type ChatDriver, type ChatState } from "@/lib/chat/types";
import { allowedEmbedOrigins, parentOrigin, postToParent } from "@/lib/embed/origins";
import { authRequiredAction, performAuthAction } from "./auth-required";

const config = { launchpadUrl: "http://localhost:3003", accountType: "launchpad_workspace" };

describe("session expired (401) action", () => {
  it("full page: launchpad login returning to the current conversation, or to the current page", () => {
    const toConversation = authRequiredAction({ href: "http://localhost:3100/chat", embedded: false, conversationId: "c 1" }, config);
    expect(toConversation.kind).toBe("redirect");
    const location = new URL(toConversation.kind === "redirect" ? toConversation.location : "");
    expect(location.origin + location.pathname).toBe("http://localhost:3003/auth/login");
    expect(location.searchParams.get("redirect")).toBe("http://localhost:3100/chat/c%201");
    const toPage = authRequiredAction({ href: "http://localhost:3100/chat?prompt=x", embedded: false, conversationId: null }, config);
    expect(toPage.kind === "redirect" && new URL(toPage.location).searchParams.get("redirect")).toBe("http://localhost:3100/chat?prompt=x");
  });

  it("embedded panel: never navigates the iframe, it notifies the host app", () => {
    expect(authRequiredAction({ href: "http://localhost:3100/embed", embedded: true, conversationId: "c1" }, config)).toEqual({ kind: "notify-parent" });
  });

  it("redirect happens after a short delay (the session-ended notice stays visible)", () => {
    vi.useFakeTimers();
    const assign = vi.fn();
    const win = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), location: { assign } } as unknown as Window;
    performAuthAction({ kind: "redirect", location: "http://login" }, win, 1500);
    expect(assign).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(assign).toHaveBeenCalledWith("http://login");
    vi.useRealTimers();
  });
});

describe("embed parent origin allowlist", () => {
  it("accepts exact origins only and ignores malformed entries", () => {
    expect(allowedEmbedOrigins("http://localhost:3003, https://workspace.duluin.com/ ,not a url,https://x.com/path")).toEqual(["http://localhost:3003", "https://workspace.duluin.com"]);
    expect(parentOrigin("http://localhost:3003/dashboard?x=1", ["http://localhost:3003"])).toBe("http://localhost:3003");
    expect(parentOrigin("https://evil.example/", ["http://localhost:3003"])).toBeNull();
    expect(parentOrigin("", ["http://localhost:3003"])).toBeNull();
  });

  it("posts to the allowed parent origin, never to '*', and not at all for an unknown parent", () => {
    const postMessage = vi.fn();
    const win = (referrer: string) => ({ document: { referrer }, parent: { postMessage } }) as unknown as Window;
    vi.stubEnv("NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS", "http://localhost:3003");
    expect(postToParent("auth-required", {}, win("http://localhost:3003/home"))).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ source: "viper", version: 1, type: "auth-required", payload: {} }, "http://localhost:3003");
    expect(postToParent("auth-required", {}, win("https://evil.example/"))).toBe(false);
    expect(postMessage).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});

class FakeDriver extends ChatStore implements ChatDriver {
  renameConversation = vi.fn(async () => undefined);
  retry = async () => undefined;
  emit(state: Partial<ChatState>) { this.set(state); }
  send = async () => undefined; decideApproval = async () => undefined; answerInput = async () => undefined; steer = async () => undefined; removeQueued = () => undefined;
  stop = async () => undefined; open = async () => undefined; reset = () => this.replace(EMPTY_CHAT);
  listConversations = async () => [];
  deleteConversation = async () => undefined;
  clearAllConversations = async () => undefined;
}

describe("ChatProvider session expiry", () => {
  it("calls onAuthRequired once per auth error, not for other errors or re-renders", () => {
    const driver = new FakeDriver();
    const onAuthRequired = vi.fn();
    const view = render(<ChatProvider driver={driver} onAuthRequired={onAuthRequired}><p>chat</p></ChatProvider>);
    driver.emit({ error: { kind: "network", message: "x" } });
    expect(onAuthRequired).not.toHaveBeenCalled();
    const expired = { kind: "auth" as const, message: "Sesi berakhir" };
    driver.emit({ status: "failed", error: expired, conversationId: "c1" });
    driver.emit({ status: "failed", error: expired });
    view.rerender(<ChatProvider driver={driver} onAuthRequired={onAuthRequired}><p>chat</p></ChatProvider>);
    expect(onAuthRequired).toHaveBeenCalledTimes(1);
    expect(onAuthRequired.mock.calls[0]![0]).toMatchObject({ conversationId: "c1" });
  });
});
