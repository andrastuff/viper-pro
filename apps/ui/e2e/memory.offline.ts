import { test, expect, type Page } from "@playwright/test";
import { modelCatalog } from "./model-catalog-fixture";

async function fixture(page: Page) {
  let note = { schemaVersion: 1, noteId: "memory-1", revision: 1, status: "active", trust: "user_asserted",
    text: "Saya suka laporan singkat", createdAt: 1, updatedAt: 1 };
  const writes: Record<string, unknown>[] = [];
  await page.context().addCookies([{ name: "APP_TOKEN", value: "offline-fixture", domain: "localhost", path: "/" }]);
  await page.route("**/api/me", route => route.fulfill({ json: { name: "Ardi", email: "fixture@example.invalid" } }));
  await page.route("**/viper-api/**", route => {
    const request = route.request(); const url = new URL(request.url());
    const response = runResponse(url.pathname, request.method());
    if (response) return route.fulfill(response);
    if (url.pathname.includes("/memory")) {
      if (request.method() === "GET") return route.fulfill({ json: { schemaVersion: 1, items: note.status === "active" ? [note] : [], hasMore: false } });
      const body = request.postDataJSON(); writes.push(body);
      if (body.expectedRevision !== undefined && body.expectedRevision !== note.revision) return route.fulfill({ status: 409,
        json: { error: { code: 'REVISION_CONFLICT', message: 'fixture revision mismatch' } } });
      note = { ...note, text: body.text ?? note.text, revision: note.revision + 1,
        status: url.pathname.endsWith("/delete") ? "deleted" : "active" };
      return route.fulfill({ json: note });
    }
    return route.fulfill({ json: { schemaVersion: 1, items: [], hasMore: false } });
  });
  return writes;
}
function runResponse(path: string, method: string) {
  if (path.endsWith('/models')) return { json: modelCatalog };
  if (path.endsWith('/events')) return { contentType: 'text/event-stream', body: suggestionStream() };
  if (path.endsWith('/runs')) return { status: 202, json: { runId: 'r', conversationId: 'c', status: 'queued', revision: 1 } };
  if (method === 'POST' && path.endsWith('/conversations')) return { status: 201, json: { schemaVersion: 1, conversationId: 'c', revision: 1, messages: [] } };
  return undefined;
}

test("memory: settings correction/deletion work on desktop and narrow screens without model calls", async ({ page }, info) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const writes = await fixture(page);
  await page.goto("/chat");
  // The server HTML shows the sidebar open; narrow screens close it on hydration. The name arrives only after that.
  await expect(page.getByRole("heading", { name: /Ardi/ })).toBeVisible();
  const sidebar = page.getByRole("button", { name: "Buka atau tutup sidebar" });
  if (!(await page.getByRole("button", { name: "Menu akun" }).isVisible())) await sidebar.first().click();
  await page.getByRole("button", { name: "Menu akun" }).click();
  await page.getByRole("menuitem", { name: "Pengaturan" }).click();
  await page.getByRole("tab", { name: "Memori", exact: true }).click();
  await page.getByRole("tab", { name: "Memori Pribadi" }).click();
  await expect(page.getByText("Saya suka laporan singkat", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Ubah", exact: true }).click();
  await page.getByLabel("Isi memori").fill("Saya suka laporan rinci");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Pengaturan' }).getByRole('list').getByText("Saya suka laporan rinci", { exact: true })).toBeVisible();
  expect(writes[0]).toMatchObject({ text: "Saya suka laporan rinci", expectedRevision: 1 });
  await page.getByRole("dialog", { name: "Pengaturan" }).screenshot({ path: info.outputPath("memory-settings.png") });
  await page.getByRole("button", { name: "Hapus", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Hapus memori ini?" });
  await confirm.getByRole("button", { name: "Hapus", exact: true }).click();
  await expect(page.getByText("Belum ada memori yang sesuai.", { exact: true })).toBeVisible();
  expect(writes[1]).toMatchObject({ expectedRevision: 2 });
  expect(errors).toEqual([]);
});

function suggestionStream() {
  const messages = [
    { id: 'a', role: 'assistant', content: [], toolCalls: [{ id: 'proposal', name: 'viper_memory_suggest', arguments: { text: 'Jawab singkat', reason: 'Permintaan Anda' } }] },
    { id: 'proposal-result', role: 'tool', toolCallId: 'proposal', outcome: 'success', content: [{ type: 'json', data: {
      kind: 'viper_memory_suggestion_v1', text: 'Jawab singkat', reason: 'Permintaan Anda', saved: false } }] },
    { id: 'final', role: 'assistant', content: [{ type: 'text', text: 'Silakan periksa usulan memori.' }] },
  ];
  const events = [{ type: 'run.started', payload: {} }, ...messages.map(message => ({ type: 'message.completed', payload: { message } })),
    { type: 'run.completed', payload: {} }];
  return events.map((event, i) => `id: ${i + 1}\ndata: ${JSON.stringify({ ...event, sequence: i + 1, runId: 'r' })}\n\n`).join('');
}

test('memory: live native proposal waits for approval and sends no automatic write', async ({ page }, info) => {
  const writes = await fixture(page); await page.goto('/chat');
  await page.getByRole('textbox', { name: 'Tanya Viper' }).fill('Saya suka jawaban singkat');
  await page.getByRole('button', { name: 'Kirim', exact: true }).click();
  // The card moves from the live view to the finished answer when the run completes; use it only after that.
  await expect(page.getByText(/^Selesai dalam/)).toBeVisible();
  const card = page.getByRole('region', { name: 'Simpan sebagai preferensi?' });
  await expect(card).toBeVisible(); expect(writes).toHaveLength(0);
  await card.screenshot({ path: info.outputPath('memory-suggestion.png') });
  await card.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByText('Memori tersimpan', { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1); expect(writes[0]).toMatchObject({ text: 'Jawab singkat', requestId: 'proposal-result' });
});
