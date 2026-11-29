import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const popup = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/lib/plugins/github-api", async (importActual) => ({ ...(await importActual<typeof import("@/lib/plugins/github-api")>()), githubLoginPopup: popup.open }));

import { githubApi, type GitHubStatus } from "@/lib/plugins/github-api";
import { GitHubPlugin } from "./GitHubPlugin";

const ready: GitHubStatus = { connected: false, localGhAvailable: true, localGhUser: "octo", oauthAvailable: true };

describe("GitHub sign-in", () => {
  beforeEach(() => { vi.restoreAllMocks(); popup.open.mockReset(); });
  afterEach(() => cleanup());

  it("opens GitHub's login in a popup, then refreshes the status when it succeeds", async () => {
    const status = vi.spyOn(githubApi, "status").mockResolvedValueOnce({ ok: true, data: ready })
      .mockResolvedValue({ ok: true, data: { ...ready, connected: true, authType: "oauth", user: { login: "octo" } } });
    const authorize = vi.spyOn(githubApi, "oauthAuthorize").mockResolvedValue({ ok: true, data: { authUrl: "https://github.com/login/oauth/authorize?x=1", redirectUri: "http://localhost/cb" } });
    popup.open.mockReturnValue({ result: Promise.resolve({ ok: true, message: "" }), cancel: () => undefined });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    fireEvent.click(screen.getByRole("button", { name: "Masuk dengan GitHub" }));
    await waitFor(() => expect(authorize).toHaveBeenCalled());
    expect(popup.open).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?x=1");
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it("shows the reason when GitHub's page reports a failure", async () => {
    vi.spyOn(githubApi, "status").mockResolvedValue({ ok: true, data: ready });
    vi.spyOn(githubApi, "oauthAuthorize").mockResolvedValue({ ok: true, data: { authUrl: "https://github.com/x", redirectUri: "http://localhost/cb" } });
    popup.open.mockReturnValue({ result: Promise.resolve({ ok: false, message: "Akses tidak diberikan di halaman GitHub." }), cancel: () => undefined });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    fireEvent.click(screen.getByRole("button", { name: "Masuk dengan GitHub" }));
    expect(await screen.findByText("Akses tidak diberikan di halaman GitHub.")).toBeTruthy();
  });

  it("explains how to enable sign-in when the server has no OAuth App, and keeps the manual ways open", async () => {
    vi.spyOn(githubApi, "status").mockResolvedValue({ ok: true, data: { ...ready, oauthAvailable: false } });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    expect(screen.queryByRole("button", { name: "Masuk dengan GitHub" })).toBeNull();
    expect(screen.getByText(/GITHUB_OAUTH_CLIENT_ID/)).toBeTruthy();
    expect(screen.getByLabelText("Personal Access Token")).toBeTruthy();
  });
});
