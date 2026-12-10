import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModelSection } from "./ModelSection";
import type { AccountView } from "@/lib/auth/account-api";
import { I18nProvider } from "@/lib/i18n";

const selectModelMock = vi.fn();
const syncModelsMock = vi.fn();
const saveModelMock = vi.fn();
const detectModelsMock = vi.fn();

const mockCatalog = {
  current: { provider: "qwen", model: "qwen-plus", effort: "low" },
  providers: [
    {
      id: "anthropic",
      name: "Anthropic Claude",
      enabled: true,
      models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", description: "" }],
    },
    {
      id: "gemini",
      name: "Google Gemini",
      enabled: false,
      models: [],
    },
    {
      id: "antigravity",
      name: "Antigravity · Google AI Pro",
      enabled: true,
      models: [{ id: "gemini-4-hydrogen-sonar", name: "Gemini 4 Hydrogen", description: "" }],
    },
    {
      id: "openai",
      name: "OpenAI",
      enabled: false,
      models: [],
    },
    {
      id: "chatgpt",
      name: "ChatGPT plan",
      enabled: true,
      models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", description: "" }],
    },
    {
      id: "qwen",
      name: "Qwen · DashScope",
      enabled: true,
      models: [
        { id: "qwen-plus", name: "Qwen Plus", description: "" },
        { id: "qwen3.8-flash", name: "Qwen 3.8 Flash", description: "" },
      ],
    },
  ],
  efforts: [{ id: "low", name: "Low", description: "" }],
};

vi.mock("@/lib/chat/use-model-config", () => ({
  useModelConfig: () => ({
    catalog: mockCatalog,
    selectModel: selectModelMock,
    syncModels: syncModelsMock,
    getModelConfig: vi.fn(),
    saveModelConfig: vi.fn(),
  }),
}));

vi.mock("@/lib/auth/account-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/account-api")>();
  return {
    ...actual,
    accountApi: {
      ...actual.accountApi,
      saveModel: (...args: unknown[]) => saveModelMock(...args),
      detectModels: (...args: unknown[]) => detectModelsMock(...args),
    },
  };
});

function makeAccountModel(overrides?: Partial<AccountView["model"]>): AccountView["model"] {
  return {
    current: { provider: "qwen", model: "qwen-plus", effort: "low" },
    configured: true,
    keys: { qwen: "environment", anthropic: "environment", gemini: "missing", openai: "missing" },
    keySources: {
      qwen: { active: "environment", hasEnv: true, hasSaved: false },
      anthropic: { active: "environment", hasEnv: true, hasSaved: false },
      gemini: { active: "missing", hasEnv: false, hasSaved: false },
      openai: { active: "missing", hasEnv: false, hasSaved: false },
    },
    oauth: {
      anthropic: { connected: true, active: false },
      gemini: { connected: true, models: [{ id: "gemini-4-hydrogen-sonar", name: "Gemini 4 Hydrogen" }] },
      openai: { connected: true, models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }] },
    },
    providers: mockCatalog.providers as unknown as AccountView["model"]["providers"],
    efforts: [{ id: "low", name: "Low" }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  saveModelMock.mockResolvedValue({
    ok: true,
    data: { current: { provider: "qwen", model: "qwen3.8-flash", effort: "low" }, resolvedModel: "qwen3.8-flash" },
  });
  selectModelMock.mockResolvedValue({
    ok: true,
    current: { provider: "qwen", model: "qwen3.8-flash", effort: "low" },
  });
  syncModelsMock.mockResolvedValue({ ok: true, catalog: mockCatalog, message: "ok" });
  detectModelsMock.mockResolvedValue({
    ok: true,
    data: { ok: true, models: [{ id: "gpt-4.1", name: "GPT-4.1" }], resolvedModel: "gpt-4.1", endpoint: "https://api.openai.com/v1" },
  });
});

afterEach(() => {
  cleanup();
});

it("lets the user enter a custom API key when .env is active and updates to resolvedModel", async () => {
  const onSaved = vi.fn();
  render(
    <I18nProvider>
      <ModelSection model={makeAccountModel()} onSaved={onSaved} canManageKeys />
    </I18nProvider>,
  );

  expect(screen.getByRole("radio", { name: /Server \.env/i }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("radio", { name: /API key kustom/i }));

  const input = screen.getByLabelText(/^API key$/i);
  fireEvent.change(input, { target: { value: "sk-sp-dummy-subscription-key" } });
  fireEvent.click(screen.getByRole("button", { name: /^Simpan$/i }));

  await waitFor(() => expect(saveModelMock).toHaveBeenCalledTimes(1));
  expect(saveModelMock).toHaveBeenCalledWith({
    provider: "qwen",
    model: "qwen-plus",
    effort: "low",
    apiKey: "sk-sp-dummy-subscription-key",
    keySource: "saved",
    keyOnly: true,
  });
  expect(selectModelMock).toHaveBeenCalledWith({
    provider: "qwen",
    model: "qwen3.8-flash",
    effort: "low",
    addModels: [],
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("lets the user switch back to the server .env key when a saved key is currently active", async () => {
  const onSaved = vi.fn();
  saveModelMock.mockResolvedValue({
    ok: true,
    data: { current: { provider: "qwen", model: "qwen-plus", effort: "low" }, resolvedModel: "qwen-plus" },
  });
  selectModelMock.mockResolvedValue({
    ok: true,
    current: { provider: "qwen", model: "qwen-plus", effort: "low" },
  });

  render(
    <I18nProvider>
      <ModelSection
        model={makeAccountModel({
          keys: { qwen: "saved" },
          keySources: { qwen: { active: "saved", hasEnv: true, hasSaved: true } },
        })}
        onSaved={onSaved}
        canManageKeys
      />
    </I18nProvider>,
  );

  fireEvent.click(screen.getByRole("radio", { name: /Server \.env/i }));
  fireEvent.click(screen.getByRole("button", { name: /^Simpan$/i }));

  await waitFor(() => expect(saveModelMock).toHaveBeenCalledTimes(1));
  expect(saveModelMock).toHaveBeenCalledWith({
    provider: "qwen",
    model: "qwen-plus",
    effort: "low",
    keySource: "environment",
    keyOnly: true,
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("unifies OAuth bridges as Option 3 and detects models for unconfigured OpenAI", async () => {
  const onSaved = vi.fn();
  render(
    <I18nProvider>
      <ModelSection model={makeAccountModel()} onSaved={onSaved} canManageKeys />
    </I18nProvider>,
  );

  // Only 5 clean families instead of 7 split cards
  expect(screen.getByRole("radio", { name: /Anthropic Claude/i })).toBeTruthy();
  expect(screen.getByRole("radio", { name: /Google Gemini/i })).toBeTruthy();
  expect(screen.getByRole("radio", { name: /OpenAI/i })).toBeTruthy();

  // Switch to OpenAI -> initially 0 models, shows locked/empty hint + Detect button works
  fireEvent.click(screen.getByRole("radio", { name: /OpenAI/i }));
  expect(screen.getByText(/Belum ada model/i)).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/^API key$/i), { target: { value: "sk-openai-live-test" } });
  fireEvent.click(screen.getByRole("button", { name: /Deteksi Model/i }));
  await waitFor(() => expect(detectModelsMock).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("GPT-4.1")).toBeTruthy();

  // Switch to Option 3: OAuth Plugin (ChatGPT / Codex) -> selects chatgpt provider
  selectModelMock.mockResolvedValue({
    ok: true,
    current: { provider: "chatgpt", model: "gpt-6.2-sol", effort: "low" },
  });
  const authGroup = screen.getByRole("radiogroup", { name: /Sumber autentikasi/i });
  fireEvent.click(within(authGroup).getByRole("radio", { name: /OAuth · ChatGPT/i }));
  fireEvent.click(screen.getByRole("button", { name: /^Simpan$/i }));
  await waitFor(() => expect(selectModelMock).toHaveBeenCalledWith({
    provider: "chatgpt",
    model: "gpt-6.2-sol",
    effort: "low",
    addModels: [],
  }));
});
