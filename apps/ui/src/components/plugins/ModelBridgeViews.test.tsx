import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelListView } from "./ClaudeProConnectView";
import { AntigravityModelsView } from "./AntigravityConnectView";
import { ChatGptModelsView } from "./ChatGptModelsView";
import { ChatGptPlugin } from "./ChatGptPlugin";
import { antigravityCopy } from "./antigravity-labels";
import type { ClaudeStatus } from "@/lib/plugins/claude-api";

vi.mock("@/lib/chat/use-model-config", () => ({ useModelConfig: () => ({
  catalog: { current: { provider: "chatgpt", model: "gpt-test" }, providers: [{ id: "chatgpt", models: [
    { id: "gpt-test", name: "GPT Test", description: "ChatGPT model" },
  ] }] }, loading: false, error: null,
}) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows models and active status without model activation buttons in all three bridges", () => {
  const noop = async () => {};
  const claude: ClaudeStatus = { connected: true, proConnected: true, detected: false,
    models: [{ id: "claude", name: "Claude Test", description: "Claude model" }], activeModel: "claude",
    mcpConnected: false, mcpConfigPath: "", launcherPath: "", toolsCount: 0, workspaceRoot: "" };
  const { container: first, unmount } = render(<ModelListView status={claude} busy={false} onSwitchAuth={noop} onDisconnect={noop} />);
  expect(within(first).getByText("Claude Test")).toBeTruthy();
  expect(within(first).getByText("Aktif di Chat")).toBeTruthy();
  expect(within(first).queryByRole("button", { name: "Gunakan" })).toBeNull();
  unmount();
  const { container: second, unmount: closeSecond } = render(<AntigravityModelsView status={{ credentialSaved: true }}
    models={[{ id: "gemini", name: "Gemini Test", description: "Gemini model" }]} activeModelId="gemini"
    busy={false} labels={antigravityCopy(true)} onDisconnect={() => {}} onSwitchToAuth={() => {}} />);
  expect(within(second).getByText("Gemini Test")).toBeTruthy();
  expect(within(second).getByText("Aktif di Chat")).toBeTruthy();
  expect(within(second).queryByRole("button", { name: "Gunakan" })).toBeNull();
  closeSecond();
  render(<ChatGptModelsView status={{ connected: true, attempt: "idle" }} />);
  expect(screen.getByText("GPT Test")).toBeTruthy();
  expect(screen.getByText("Aktif di Chat")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Gunakan" })).toBeNull();
});

it("opens ChatGPT models when connected and keeps workspace controls on the authorization tab", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json({ connected: true, attempt: "idle", activeConnection: "legacy",
    connections: [{ id: "legacy", label: "Workspace 1", connected: true }] })));
  render(<ChatGptPlugin />);
  await screen.findByText("Paket ChatGPT terhubung");
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) ChatGPT plan$/ }));
  expect(screen.getByText("GPT Test")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Otorisasi & Akun Baru" }));
  expect(screen.getByLabelText("Workspace ChatGPT")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Tambah workspace" })).toBeTruthy();
});
