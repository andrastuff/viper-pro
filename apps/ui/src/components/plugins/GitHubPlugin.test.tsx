import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { githubApi, type GitHubStatus } from "@/lib/plugins/github-api";
import { GitHubPlugin } from "./GitHubPlugin";

const off: GitHubStatus = { connected: false, localGhAvailable: true, localGhUser: "octo" };
const on: GitHubStatus = { connected: true, authType: "pat", user: { login: "octo" }, scopes: ["repo"], localGhAvailable: false };

describe("GitHubPlugin", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it("connects with a personal access token and refreshes the status", async () => {
    const status = vi.spyOn(githubApi, "status").mockResolvedValueOnce({ ok: true, data: off }).mockResolvedValue({ ok: true, data: on });
    const connect = vi.spyOn(githubApi, "connect").mockResolvedValue({ ok: true, data: { ok: true } });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    expect(screen.getByRole("button", { name: /gh CLI/i })).toBeTruthy(); // offered because gh is signed in locally
    fireEvent.change(screen.getByLabelText("Personal Access Token"), { target: { value: " ghp_abc " } });
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ token: "ghp_abc" }));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText(/@octo/)).length).toBeGreaterThan(0);
  });

  it("connects through the local gh CLI", async () => {
    vi.spyOn(githubApi, "status").mockResolvedValue({ ok: true, data: off });
    const connect = vi.spyOn(githubApi, "connect").mockResolvedValue({ ok: true, data: { ok: true } });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    fireEvent.click(screen.getByRole("button", { name: /gh CLI/i }));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ useLocalGh: true }));
  });

  it("shows the server's reason when the token is rejected and keeps the field", async () => {
    vi.spyOn(githubApi, "status").mockResolvedValue({ ok: true, data: { ...off, localGhAvailable: false } });
    vi.spyOn(githubApi, "connect").mockResolvedValue({ ok: false, code: "INVALID_TOKEN", message: "Bad credentials" });
    render(<GitHubPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/i }));
    fireEvent.change(screen.getByLabelText("Personal Access Token"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
    expect(await screen.findByText("Bad credentials")).toBeTruthy();
    expect((screen.getByLabelText("Personal Access Token") as HTMLInputElement).value).toBe("bad");
    expect(screen.queryByRole("button", { name: /gh CLI/i })).toBeNull();
  });
});
