import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { CustomAgents } from "./CustomAgents";

const tools = [{ name: "os_file_read", description: "Reads a file", host: false, readOnly: true }, { name: "os_shell_exec", description: "Runs a command", host: true, readOnly: false }];
const subAgents = [{ name: "explorer", description: "finds facts" }];
const agent = { id: "agent-1", name: "Asisten HR", instructions: "Jawab soal cuti.", tools: ["os_file_read", "gone_tool"], tier: "parent", subAgents: [], openGroups: false,
  createdAt: "2026-12-30T00:00:00Z", telegram: { connected: false } };
type Call = { method: string; path: string; body: unknown };

function core(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>(async (url, options) => {
    const call = { method: options?.method ?? "GET", path: String(url).split("/custom-agents")[1] ?? "", body: options?.body ? JSON.parse(String(options.body)) : undefined };
    calls.push(call);
    const data = answer(call);
    return data instanceof Response ? data : Response.json(data);
  }));
  return calls;
}
const show = () => render(<I18nProvider><CustomAgents /></I18nProvider>);

beforeEach(() => updatePrefs({ locale: "id" }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("creates an agent from the form and warns about a tool with server access", async () => {
  const calls = core(({ method }) => method === "POST" ? { ...agent, name: "Baru" } : { agents: [], tools, subAgents });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Buat agen" }));
  fireEvent.change(screen.getByLabelText("Nama agen"), { target: { value: "Baru" } });
  fireEvent.change(screen.getByLabelText("Penegasan agen"), { target: { value: "Kamu asisten HR." } });
  expect((screen.getByLabelText("os_shell_exec") as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText(/anggota grup, bisa menjalankan/)).toBeNull();
  fireEvent.click(screen.getByLabelText("os_shell_exec"));
  expect(screen.getByText(/anggota grup, bisa menjalankan/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("explorer"));
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await screen.findByText("Baru");
  expect(calls.find(call => call.method === "POST")).toEqual({ method: "POST", path: "",
    body: { name: "Baru", instructions: "Kamu asisten HR.", ownPrompt: false, tools: ["os_shell_exec"], tier: "parent", subAgents: ["explorer"], openGroups: false } });
});

it("drops choices the server no longer offers when an agent is edited", async () => {
  const calls = core(({ method }) => method === "PUT" ? agent : { agents: [agent], tools, subAgents });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Ubah" }));
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toMatchObject({ tools: ["os_file_read"] }));
});

it("chats with an agent and lets the owner approve a tool", async () => {
  let approved = false;
  const calls = core(({ method, path }) => {
    if (path.endsWith("/messages")) return { conversationId: "c", runId: "r" };
    if (path.endsWith("/approvals/a")) { approved = true; return { ok: true }; }
    if (path.endsWith("/runs/r")) return approved ? { status: "completed", answer: "Sudah dibaca.", question: null, approvals: [] }
      : { status: "waiting_for_approval", answer: null, question: null, approvals: [{ id: "a", tool: "os_file_read", arguments: "{}" }] };
    return method === "GET" ? { agents: [agent], tools, subAgents } : {};
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Asisten HR/ }));
  fireEvent.change(screen.getByLabelText("Pesan"), { target: { value: "Baca file" } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
  fireEvent.click(await screen.findByRole("button", { name: "Setujui" }));
  await screen.findByText("Sudah dibaca.", undefined, { timeout: 4000 });
  expect(calls.find(call => call.path.endsWith("/approvals/a"))?.body).toEqual({ decision: "accept" });
});

it("connects a bot and offers the Start link before other users", async () => {
  const connected = { ...agent, telegram: { connected: true, bot: { username: "hr_bot" }, chat: null, allowedUsers: [], state: "running", lastError: null } };
  const calls = core(({ method, path }) => path.endsWith("/pair") ? { link: "https://t.me/hr_bot?start=x" } : method === "PUT" ? connected : { agents: [agent], tools, subAgents });
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Asisten HR/ }));
  fireEvent.change(screen.getByLabelText("Token bot dari @BotFather"), { target: { value: " 1:abc " } });
  fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
  fireEvent.click(await screen.findByRole("button", { name: "Buat tautan Start" }));
  expect((await screen.findByRole("link", { name: "Buka bot dan tekan Start" })).getAttribute("href")).toBe("https://t.me/hr_bot?start=x");
  expect(calls.find(call => call.method === "PUT")?.body).toEqual({ botToken: "1:abc" });
  expect(screen.queryByLabelText(/User ID lain/)).toBeNull();
});

it("fills the form from a template and offers the files an agent made", async () => {
  const draft = { name: "Analis Data", instructions: "Kamu analis data.", tools: ["os_file_read"], tier: "parent", subAgents: [], openGroups: true };
  const calls = core(({ method, path }) => {
    if (path.endsWith("/messages")) return { conversationId: "c", runId: "r" };
    if (path.endsWith("/runs/r")) return { status: "completed", answer: "Laporan siap.", question: null, approvals: [], files: [{ name: "laporan.pdf", link: "/files/a?x=1" }] };
    if (path.includes("/file?")) return new Response("no", { status: 404 });
    return method === "POST" ? { ...agent, ...draft } : { agents: [], tools, subAgents, templates: [{ id: "analyst", draft }] };
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Buat agen" }));
  fireEvent.change(screen.getByLabelText("Mulai dari"), { target: { value: "analyst" } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await screen.findByRole("button", { name: /Analis Data/ });
  expect(calls.find(call => call.method === "POST")?.body).toEqual(draft);
  fireEvent.change(screen.getByLabelText("Pesan"), { target: { value: "Buat laporan" } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
  fireEvent.click(await screen.findByRole("button", { name: "laporan.pdf" }, { timeout: 4000 }));
  await screen.findByText(/File tidak bisa diunduh/);
  expect(calls.at(-1)?.path).toBe("/agent-1/file?link=%2Ffiles%2Fa%3Fx%3D1");
});

it("saves a proposed memory only on request, and lists and deletes memories", async () => {
  let memories: { noteId: string; text: string }[] = [];
  const calls = core(({ method, path }) => {
    if (path.endsWith("/memories") && method === "POST") { memories = [{ noteId: "n1", text: "Gaji pokok = basic_salary." }]; return {}; }
    if (path.endsWith("/memories")) return { memories };
    if (path.endsWith("/memories/n1")) { memories = []; return {}; }
    if (path.endsWith("/messages")) return { conversationId: "c", runId: "r" };
    if (path.endsWith("/runs/r")) return { status: "completed", answer: "Menunggu persetujuan.", question: null, approvals: [], memories: ["Gaji pokok = basic_salary."] };
    return { agents: [agent], tools, subAgents };
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Asisten HR/ }));
  await screen.findByText("Belum ada memori.");
  fireEvent.change(screen.getByLabelText("Pesan"), { target: { value: "Ingat ini" } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
  await screen.findByText("Agen mengusulkan memori:", undefined, { timeout: 4000 });
  expect(calls.some(call => call.method === "POST" && call.path.endsWith("/memories"))).toBe(false);
  fireEvent.click(screen.getAllByRole("button", { name: "Simpan memori" }).find(button => !(button as HTMLButtonElement).disabled)!);
  fireEvent.click(await screen.findByRole("button", { name: /Hapus memori: Gaji pokok/ }));
  await screen.findByText("Belum ada memori.");
  expect(screen.queryByText("Agen mengusulkan memori:")).toBeNull();
  expect(calls.find(call => call.method === "POST" && call.path.endsWith("/memories"))?.body).toEqual({ text: "Gaji pokok = basic_salary." });
});

it("stays hidden for accounts that are not the administrator", async () => {
  core(() => Response.json({ error: { message: "no" } }, { status: 403 }));
  const { container } = show();
  await waitFor(() => expect(container.querySelector("#custom-agents")).toBeNull());
});
