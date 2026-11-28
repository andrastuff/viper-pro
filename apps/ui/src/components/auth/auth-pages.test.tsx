import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authId } from "@/lib/auth/labels";
import { clearSession, type OnboardingState } from "@/lib/auth/pro-auth";
import { LoginForm } from "./LoginForm";
import { SetupWizard, accountError, modelError, stepIndex } from "./SetupWizard";
import type { SetupForm } from "./SetupSteps";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearSession(); });

const onboarding: OnboardingState = {
  step: "model", account: { email: "ardi@duluin.com", displayName: "ardia", role: "owner", onboarded: false }, suggestedName: "ardia",
  keys: { anthropic: "environment", gemini: "missing", openai: "missing" },
  current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
  providers: [{ id: "anthropic", name: "Anthropic Claude", models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }] },
    { id: "gemini", name: "Google Gemini", models: [{ id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }] }],
  health: { database: "postgres", python: true }, modelConfigured: true, termsVersion: "2026-11-23",
};
const form: SetupForm = { code: "", email: "ardi@duluin.com", password: "long-enough", confirm: "long-enough",
  provider: "anthropic", model: "claude-opus-5-5", apiKey: "", displayName: "ardia", skipped: false, accepted: false };

/** Fake core: records calls, answers by path. */
function core(routes: Record<string, (body: unknown) => [number, unknown]>) {
  const calls: { path: string; body?: unknown; auth: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    // Sign-in and setup go through the Next routes (/api/auth/*), which forward to core and keep the HttpOnly cookie. The
    // setup question comes from /api/setup-status (the same module proxy.ts uses), so it is mapped to core's endpoint here.
    const path = url.replace(/^\/viper-api/, "").replace(/^\/api\/auth\/login$/, "/api/pro/auth/login").replace(/^\/api\/auth\/setup$/, "/api/pro/setup")
      .replace(/^\/api\/setup-status$/, "/api/pro/setup/status"); const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body, auth: new Headers(init?.headers).get("authorization") });
    const [status, json] = routes[path]?.(body) ?? [404, {}];
    return Response.json(json, { status });
  }));
  return calls;
}

describe("setup wizard logic", () => {
  it("validates the account step: code only when required, email, password length and match", () => {
    expect(accountError(form, false, authId)).toBeNull();
    expect(accountError(form, true, authId)).toBe(authId.codeHint);
    expect(accountError({ ...form, email: "nope" }, false, authId)).toBe(authId.emailInvalid);
    expect(accountError({ ...form, password: "short", confirm: "short" }, false, authId)).toBe(authId.passwordHint);
    expect(accountError({ ...form, confirm: "different!" }, false, authId)).toBe(authId.passwordMismatch);
  });
  it("needs an API key only when the server has none; maps server steps to wizard steps", () => {
    expect(modelError(form, onboarding, authId)).toBeNull();
    expect(modelError({ ...form, provider: "gemini", model: "gemini-3.8-flash" }, onboarding, authId)).toBe(authId.keyRequired);
    expect(stepIndex("model")).toBe(1); expect(stepIndex("profile")).toBe(2);
  });
});

describe("pages", () => {
  it("keeps the setup code through Strict Mode effect replay", async () => {
    window.history.replaceState(null, "", "/setup#code=ABCD-EFGH");
    core({ "/api/pro/setup/status": () => [200, { needsSetup: true, phase: "account", codeRequired: true }] });
    render(<StrictMode><SetupWizard /></StrictMode>);
    const code = await screen.findByLabelText(authId.code) as HTMLInputElement;
    expect(code.value).toBe("ABCD-EFGH");
    expect(window.location.hash).toBe("");
  });
  it("/setup: account (with password eye) → model → name; each step saved on the server", async () => {
    window.history.replaceState(null, "", "/setup");
    let step = "model";
    vi.stubEnv("STANDALONE_AUTH", "true");
    const calls = core({
      "/api/pro/setup/status": () => [200, { needsSetup: true, phase: "account", codeRequired: false }],
      // The Next route keeps the real token in an HttpOnly cookie; scripts see "session" and the readable marker.
      "/api/pro/setup": () => { document.cookie = "viper_signed_in=1; path=/"; return [200, { token: "session", expiresAt: null, account: onboarding.account }]; },
      "/api/pro/onboarding": () => [200, { ...onboarding, step }],
      "/api/pro/onboarding/model": () => { step = "profile"; return [200, { step }]; },
      "/api/pro/onboarding/complete": () => [500, { error: { code: "X", message: "stop here" } }],
    });
    render(<SetupWizard />);
    const password = await screen.findByLabelText(authId.password) as HTMLInputElement;
    expect(screen.queryByLabelText(authId.code)).toBeNull();
    expect(password.type).toBe("password");
    fireEvent.click(screen.getAllByRole("button", { name: authId.showPassword })[0]!);
    expect(password.type).toBe("text"); // eye icon reveals the password
    fireEvent.change(screen.getByLabelText(authId.email), { target: { value: "Ardi@Duluin.com" } });
    fireEvent.change(password, { target: { value: "long-enough" } });
    fireEvent.change(screen.getByLabelText(authId.passwordConfirm), { target: { value: "long-enough" } });
    fireEvent.click(screen.getByRole("button", { name: authId.next }));
    expect(await screen.findByText(authId.keyFromEnv)).toBeTruthy(); // step 2 after the account was created
    expect(calls.find((c) => c.path === "/api/pro/setup")?.body).toEqual({ email: "ardi@duluin.com", password: "long-enough" });
    fireEvent.click(screen.getByRole("button", { name: authId.next }));
    const name = await screen.findByLabelText(authId.displayName) as HTMLInputElement; // the name comes last
    expect(name.value).toBe("ardia");
    expect(screen.getByText(authId.roleOwner)).toBeTruthy(); // role shown on the last step
    const start = screen.getByRole("button", { name: authId.start }) as HTMLButtonElement;
    expect(start.disabled).toBe(true); // only after the acknowledgement
    fireEvent.click(screen.getByLabelText(authId.termsAccept));
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    expect(await screen.findByText("stop here")).toBeTruthy();
    expect(calls.find((c) => c.path === "/api/pro/onboarding/complete")?.body).toEqual({ displayName: "ardia", acceptedTerms: "2026-11-23" });
    expect(calls.filter((c) => c.path.startsWith("/api/pro/onboarding/")).every((c) => c.auth === "Bearer session")).toBe(true);
    vi.unstubAllEnvs(); document.cookie = "viper_signed_in=; max-age=0; path=/";
  });

  it("/setup resumes at the saved step after a later sign-in (closed after step 1)", async () => {
    window.history.replaceState(null, "", "/setup");
    document.cookie = "APP_TOKEN=vps_resume; path=/";
    core({ "/api/pro/setup/status": () => [200, { needsSetup: true, phase: "continue" }], "/api/pro/onboarding": () => [200, onboarding] });
    render(<SetupWizard />);
    expect(await screen.findByText(authId.resumed)).toBeTruthy();
    expect(screen.getByText(authId.keyFromEnv)).toBeTruthy(); // model step, not the account step
    expect(screen.queryByLabelText(authId.email)).toBeNull();
  });

  it("/setup model step can be skipped; the summary then says the model is set up in .env", async () => {
    window.history.replaceState(null, "", "/setup");
    document.cookie = "APP_TOKEN=vps_skip; path=/";
    const calls = core({ "/api/pro/setup/status": () => [200, { needsSetup: true, phase: "continue" }], "/api/pro/onboarding": () => [200, onboarding],
      "/api/pro/onboarding/model": () => [200, { step: "profile", skipped: true }] });
    render(<SetupWizard />);
    expect(await screen.findByText(authId.skipHint)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: authId.skipModel }));
    expect(await screen.findByText(authId.modelSkipped)).toBeTruthy();
    expect(calls.find((c) => c.path === "/api/pro/onboarding/model")?.body).toEqual({ skip: true });
  });

  it("/login uses email, explains a wrong password, and says when setup must be continued", async () => {
    window.history.replaceState(null, "", "/login");
    core({ "/api/pro/setup/status": () => [200, { needsSetup: true, phase: "continue" }],
      "/api/pro/auth/login": () => [401, { error: { code: "INVALID_LOGIN", message: "x" } }] });
    render(<LoginForm />);
    expect(await screen.findByText(authId.continueSetup)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(authId.email), { target: { value: "ardi@duluin.com" } });
    fireEvent.change(screen.getByLabelText(authId.password), { target: { value: "nope-nope" } });
    fireEvent.click(screen.getByRole("button", { name: authId.loginSubmit }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(authId.loginFailed));
  });

  it("/login renders Workspace Google, Microsoft, and Duluin options and shows SSO errors", async () => {
    window.history.replaceState(null, "", "/login?sso_error=Akses%20dibatalkan");
    core({
      "/api/pro/setup/status": () => [200, { needsSetup: false }],
      "/api/auth/sso/microsoft": () => [400, { error: { code: "SSO_NOT_CONFIGURED", message: "Workspace Microsoft belum dikonfigurasi." } }],
    });
    render(<LoginForm />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Akses dibatalkan");
    expect(screen.getByRole("button", { name: authId.workspaceGoogle })).toBeTruthy();
    expect(screen.getByRole("button", { name: authId.workspaceMicrosoft })).toBeTruthy();
    expect(screen.getByRole("button", { name: authId.workspaceDuluin })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: authId.workspaceMicrosoft }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Workspace Microsoft belum dikonfigurasi."));
  });
});
