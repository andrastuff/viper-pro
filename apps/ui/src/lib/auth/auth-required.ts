import { postToParent } from "@/lib/embed/origins";
import { browserNavDeps, safeNavigate, type NavDeps } from "@/lib/nav/safe-navigate";
import { launchpadConfig, loginUrl, standaloneAuth, type LaunchpadConfig } from "./session";

export type AuthAction =
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "notify-parent" }
  /** Standalone (viper-pro auth): stay on the page; the chat shows the session error. */
  | { readonly kind: "stay" };

export interface AuthContext {
  readonly href: string;
  /** True inside the embed.js iframe: never navigate the iframe to the launchpad. */
  readonly embedded: boolean;
  /** Conversation in progress, so the user comes back to it after signing in again. */
  readonly conversationId: string | null;
}

/**
 * What to do when viper-host answers 401 (token expired or signed out at the launchpad):
 * - full page: go to the launchpad login and come back to this conversation (/chat/:id) or page;
 * - embedded panel: tell the host app (`auth-required`); the panel itself shows the sign-in prompt.
 */
export function authRequiredAction(context: AuthContext, config: LaunchpadConfig = launchpadConfig(), standalone = standaloneAuth()): AuthAction {
  if (context.embedded) return { kind: "notify-parent" };
  const current = new URL(context.href);
  const back = context.conversationId ? new URL(`/chat/${encodeURIComponent(context.conversationId)}`, current.origin) : current;
  // Standalone: session expired or an interim token closed by onboarding: viper-pro's own sign-in, then back here.
  if (standalone) return { kind: "redirect", location: new URL(`/login?reason=expired&next=${encodeURIComponent(back.pathname)}`, current.origin).toString() };
  return { kind: "redirect", location: loginUrl(back.toString(), config) };
}

/**
 * Browser side effect for an AuthAction. The redirect waits briefly so the "session ended" notice is visible.
 *
 * A 401 that keeps happening (a stale cookie, a second core, a guard that disagrees) used to navigate to /login every
 * second and a half, and /login handed the visitor straight back: an endless reload the user cannot stop. The
 * destination is recorded per tab now, so a repeat within the window is dropped and `onBlocked` lets the caller keep
 * its own error banner instead of the page silently reloading.
 */
export function performAuthAction(
  action: AuthAction,
  win: Window = window,
  delayMs = 1500,
  hooks: { readonly deps?: NavDeps; readonly onBlocked?: () => void } = {},
): void {
  if (action.kind === "stay") return;
  if (action.kind === "notify-parent") {
    postToParent("auth-required", {}, win);
    return;
  }
  const deps = hooks.deps ?? browserNavDeps(win);
  win.setTimeout(() => {
    if (safeNavigate(action.location, deps).kind === "blocked") hooks.onBlocked?.();
  }, delayMs);
}