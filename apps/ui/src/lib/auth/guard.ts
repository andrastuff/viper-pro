import { LOGIN_RETURN_PARAMS, TOKEN_COOKIES, loginUrl, standaloneAuth, type LaunchpadConfig } from "./session";
import { SESSION_COOKIES } from "./session-cookie";

export type GuardDecision =
  | { readonly kind: "next" }
  | { readonly kind: "redirect"; readonly location: string };

export interface GuardRequest {
  readonly url: string;
  readonly hasCookie: (name: string) => boolean;
}

/**
 * Optimistic route guard for /chat (runs in proxy.ts). It only checks that a launchpad token cookie
 * exists; viper-host validates the token on every API call and the UI handles 401 itself.
 * 1. Strip launchpad return parameters from the URL (they must not stay in history or logs).
 * 2. Without a token cookie, send the user to the launchpad login with a redirect back here.
 */
export function guardChatRequest(request: GuardRequest, config: LaunchpadConfig, standalone = standaloneAuth()): GuardDecision {
  const url = new URL(request.url);
  const returnParams = LOGIN_RETURN_PARAMS.filter((name) => url.searchParams.has(name));
  if (returnParams.length > 0) {
    for (const name of returnParams) url.searchParams.delete(name);
    return { kind: "redirect", location: url.toString() };
  }
  // Standalone: the HttpOnly Viper Pro session cookie (a leftover readable APP_TOKEN no longer counts).
  if ((standalone ? SESSION_COOKIES : TOKEN_COOKIES).some((name) => request.hasCookie(name))) return { kind: "next" };
  // Standalone: viper-pro's own sign-in page; never the SSO launchpad.
  if (standalone) {
    const destination = url.searchParams.get("settings") === "general" ? `${url.pathname}?settings=general` : url.pathname;
    return { kind: "redirect", location: new URL(`/login?next=${encodeURIComponent(destination)}`, url.origin).toString() };
  }
  return { kind: "redirect", location: loginUrl(url.toString(), config) };
}
