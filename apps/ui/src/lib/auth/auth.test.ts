import { describe, expect, it } from "vitest";
import { guardChatRequest } from "./guard";
import { loginUrl, standaloneAuth, tokenFromCookieHeader } from "./session";
import { authRequiredAction } from "./auth-required";

const config = { launchpadUrl: "http://localhost:3003", accountType: "launchpad_workspace" };
const cookies = (...names: string[]) => (name: string) => names.includes(name);

describe("launchpad sign-in", () => {
  it("builds the launchpad login URL with account type and an encoded return URL", () => {
    const url = new URL(loginUrl("http://localhost:3100/chat/c-1?x=1", config));
    expect(url.origin + url.pathname).toBe("http://localhost:3003/auth/login");
    expect(url.searchParams.get("account_type")).toBe("launchpad_workspace");
    expect(url.searchParams.get("redirect")).toBe("http://localhost:3100/chat/c-1?x=1");
  });

  it("reads APP_TOKEN or app_token from a cookie string, ignoring empty values", () => {
    expect(tokenFromCookieHeader("theme=dark; APP_TOKEN=abc.def%3D; other=1")).toBe("abc.def=");
    expect(tokenFromCookieHeader("app_token=xyz")).toBe("xyz");
    expect(tokenFromCookieHeader("APP_TOKEN=; theme=dark")).toBeNull();
    expect(tokenFromCookieHeader("")).toBeNull();
  });
});

describe("chat route guard", () => {
  it("lets a request with a token cookie through", () => {
    expect(guardChatRequest({ url: "http://localhost:3100/chat", hasCookie: cookies("app_token") }, config)).toEqual({ kind: "next" });
  });

  it("redirects to the launchpad login without a token cookie, returning to the same URL", () => {
    const decision = guardChatRequest({ url: "http://localhost:3100/chat/c-9", hasCookie: cookies() }, config);
    expect(decision.kind).toBe("redirect");
    const location = new URL(decision.kind === "redirect" ? decision.location : "");
    expect(location.searchParams.get("redirect")).toBe("http://localhost:3100/chat/c-9");
  });

  it("removes launchpad return parameters before anything else", () => {
    const decision = guardChatRequest({ url: "http://localhost:3100/chat?sso_user_id=u1&app_token=t&keep=1", hasCookie: cookies("APP_TOKEN") }, config);
    expect(decision).toEqual({ kind: "redirect", location: "http://localhost:3100/chat?keep=1" });
  });
});

describe("STANDALONE_AUTH (viper-pro owns auth)", () => {
  const config = { launchpadUrl: "http://localhost:3003", accountType: "launchpad_workspace" };
  it("keeps the Telegram settings destination through sign-in", () => {
    expect(guardChatRequest({ url: "http://localhost:3100/chat?settings=general", hasCookie: cookies() }, config, true))
      .toEqual({ kind: "redirect", location: "http://localhost:3100/login?next=%2Fchat%3Fsettings%3Dgeneral" });
  });
  it("never redirects /chat to the SSO launchpad: without a session it goes to viper-pro's own /login", () => {
    expect(guardChatRequest({ url: "http://localhost:3100/chat/c1", hasCookie: () => false }, config, true))
      .toEqual({ kind: "redirect", location: "http://localhost:3100/login?next=%2Fchat%2Fc1" });
    expect(guardChatRequest({ url: "http://localhost:3100/chat", hasCookie: () => true }, config, true)).toEqual({ kind: "next" });
    expect(guardChatRequest({ url: "http://localhost:3100/chat", hasCookie: () => false }, config, false).kind).toBe("redirect");
  });
  it("an expired session goes to viper-pro's /login and back to the conversation; the embed still notifies its host", () => {
    const page = { href: "http://localhost:3100/chat/c1", embedded: false, conversationId: "c1" };
    expect(authRequiredAction(page, config, true)).toEqual({ kind: "redirect", location: "http://localhost:3100/login?reason=expired&next=%2Fchat%2Fc1" });
    expect(authRequiredAction(page, config, false).kind).toBe("redirect");
    expect(authRequiredAction({ ...page, embedded: true }, config, true)).toEqual({ kind: "notify-parent" });
  });
  it("reads the flag from the environment (default off)", () => {
    const previous = process.env.STANDALONE_AUTH;
    try {
      delete process.env.STANDALONE_AUTH; expect(standaloneAuth()).toBe(false);
      process.env.STANDALONE_AUTH = "true"; expect(standaloneAuth()).toBe(true);
    } finally { if (previous === undefined) delete process.env.STANDALONE_AUTH; else process.env.STANDALONE_AUTH = previous; }
  });
});
