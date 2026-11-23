/**
 * Session facts shared by the proxy (server) and the browser. The token itself is issued by the
 * launchpad (workspace.duluin) and stored in a parent-domain cookie; viper-ui never creates it.
 */
export const TOKEN_COOKIES = ["APP_TOKEN", "app_token"] as const;

/** Query parameters the launchpad may append on its redirect back; removed from the address bar. */
export const LOGIN_RETURN_PARAMS = ["sso_user_id", "app_token", "account_type"] as const;

/**
 * STANDALONE_AUTH=true: viper-pro owns authentication (its own login/onboarding), so the UI never sends users to the
 * Duluin launchpad SSO. false (default): the existing launchpad SSO flow. Public value, baked at build (next.config).
 */
export function standaloneAuth(): boolean {
  return process.env.STANDALONE_AUTH === "true";
}

/** Signs out of a standalone (viper-pro) session: drops the token cookie on this origin. */
export function clearBrowserToken(): void {
  for (const name of TOKEN_COOKIES) document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`;
}

export interface LaunchpadConfig {
  readonly launchpadUrl: string;
  readonly accountType: string;
}

export function launchpadConfig(): LaunchpadConfig {
  return {
    launchpadUrl: process.env.LAUNCHPAD_URL ?? "http://localhost:3003",
    accountType: process.env.LAUNCHPAD_ACCOUNT_TYPE ?? "launchpad_workspace",
  };
}

/** `${LAUNCHPAD_URL}/auth/login?account_type=…&redirect=<returnTo>`; the launchpad sends the user back to returnTo. */
export function loginUrl(returnTo: string, config: LaunchpadConfig = launchpadConfig()): string {
  const url = new URL("/auth/login", config.launchpadUrl);
  url.searchParams.set("account_type", config.accountType);
  url.searchParams.set("redirect", returnTo);
  return url.toString();
}

/** Token from a `document.cookie`-style string; first non-empty known cookie wins. */
export function tokenFromCookieHeader(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if ((TOKEN_COOKIES as readonly string[]).includes(rawName ?? "") && value) return decodeURIComponent(value);
  }
  return null;
}

/** Browser only: the current token, or null when the user is not signed in at the launchpad. */
export function readBrowserToken(): string | null {
  return typeof document === "undefined" ? null : tokenFromCookieHeader(document.cookie);
}
