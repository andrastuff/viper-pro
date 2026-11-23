import { test, expect, type Page } from "@playwright/test";

// All HTTP/profile/model data is synthetic. No backend, SSO, MCP or model call is made.
const parentUrl = "http://localhost:3003/viper-offline-fixture";
const fixtureUrl = `http://localhost:${process.env.E2E_OFFLINE_PORT ?? "3399"}`;
const answer = "Halo! Ada yang bisa saya bantu?";

async function prepare(page: Page) {
  const failures: string[] = [];
  page.on("requestfailed", request => failures.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on("console", message => { if (message.type() === "error") failures.push(message.text()); });
  page.on("pageerror", error => failures.push(error.message));
  const loader = await page.request.get(`${fixtureUrl}/embed/v1.js`);
  expect(loader.status()).toBe(200);
  expect(await loader.text()).toContain("data-viper-ready");
  const requests: Record<string, unknown>[] = [];
  await page.context().addCookies([{ name: "APP_TOKEN", value: "offline-fixture", domain: "localhost", path: "/" }]);
  await page.route("**/api/me", route => route.fulfill({ json: { name: "Ardi", email: "fixture@example.invalid" } }));
  await page.route("**/viper-api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/events")) return route.fulfill({ contentType: "text/event-stream", body: stream() });
    if (url.pathname.endsWith("/runs")) {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { runId: "r", conversationId: "c", status: "queued", revision: 1 } });
    }
    return route.fulfill({ json: { conversationId: "c", revision: 1, messages: [], items: [] } });
  });
  await page.route(parentUrl, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
    <body style="margin:0;background:#f5f5fa;font:16px system-ui"><main style="padding:24px">
    <h1>Workspace</h1><button data-viper-toggle>Ask Viper</button></main>
    <script>addEventListener('viper:ready',()=>Viper.setContext({page:'fixture-page',value:'never-send'}));</script>
    <script src="${fixtureUrl}/embed/v1.js" data-app="fixture" data-mode="push" data-width="420"></script>
    </body></html>` }));
  await page.goto(parentUrl);
  try { await expect(page.locator("html")).toHaveAttribute("data-viper-ready", ""); }
  catch { throw new Error(`Embed loader did not start: ${failures.join("; ")}`); }
  await page.getByRole("button", { name: "Ask Viper" }).click();
  return requests;
}

function stream() {
  const events = [
    { sequence: 1, runId: "r", type: "run.started", payload: {} },
    { sequence: 2, runId: "r", type: "message.completed", payload: { message: { id: "m", role: "assistant",
      content: [{ type: "text", text: answer }] } } },
    { sequence: 3, runId: "r", type: "run.completed", payload: {} },
  ];
  return events.map(event => `id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}

test("embed: clean header, history, viewport fit and text-only greeting", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const requests = await prepare(page);
  const panel = page.frameLocator("#viper-panel iframe");
  await expect(panel.getByRole("textbox", { name: "Tanya Viper" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Pengaturan" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Obrolan baru" })).toBeVisible();
  await page.locator("#viper-panel").screenshot({ path: info.outputPath("embed-empty.png") });
  await panel.getByRole("button", { name: "Riwayat" }).click();
  await expect(panel.getByRole("dialog", { name: "Riwayat" })).toBeVisible();
  await panel.getByRole("button", { name: "Tutup", exact: true }).click();
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await panel.getByRole("textbox", { name: "Tanya Viper" }).fill("Halo");
  await panel.getByRole("button", { name: "Kirim", exact: true }).click();
  await expect(panel.getByText(answer, { exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].input).toEqual({ content: [{ type: "text", text: "Halo" }] });
  const frame = page.frames().find(value => value.url().includes("/embed?"))!;
  const fits = await frame.evaluate(() => ({ horizontal: document.documentElement.scrollWidth <= innerWidth,
    vertical: document.documentElement.scrollHeight <= innerHeight }));
  expect(fits).toEqual({ horizontal: true, vertical: true });
  await page.locator("#viper-panel").screenshot({ path: info.outputPath("embed-conversation.png") });
  await panel.getByRole("button", { name: "Tutup panel" }).click();
  await expect(page.locator("#viper-panel")).toBeHidden();
  expect(errors).toEqual([]);
});
