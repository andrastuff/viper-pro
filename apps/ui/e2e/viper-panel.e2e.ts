import { existsSync, readFileSync } from "node:fs";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";

// The launchpad token is read from a file and set as the APP_TOKEN cookie, exactly as workspace login would.
// It is never printed or written into reports (traces keep cookies, so they stay in the git-ignored e2e/results).
const tokenFile = process.env.E2E_TOKEN_FILE ?? "";
const token = tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : "";

// translateX(0) as the browser computes it.
const OPEN = "matrix(1, 0, 0, 1, 0, 0)";
const READ_QUESTION = process.env.E2E_READ_QUESTION ?? "Ardi Mahendra lahir tanggal berapa?";
const READ_EXPECT = new RegExp(process.env.E2E_READ_EXPECT ?? "1991");
// Only create_schedule is approval-gated today (shift types are read-only).
const WRITE_REQUEST = process.env.E2E_WRITE_REQUEST
  ?? "Buatkan jadwal Shift Pagi (dummy MCP) untuk Agus Setiawan tanggal 30 November 2026.";

test.skip(!token, "E2E_TOKEN_FILE is not set or missing (launchpad APP_TOKEN)");

test.beforeEach(async ({ context, baseURL }) => {
  const { hostname } = new URL(baseURL ?? "http://localhost:3003");
  await context.addCookies([{ name: "APP_TOKEN", value: token, domain: hostname, path: "/", sameSite: "Lax" }]);
});

async function openPanel(page: Page): Promise<FrameLocator> {
  await page.goto("/");
  const toggle = page.locator("[data-viper-toggle]").first();
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  // embed.js loads after hydration; a click before it binds is a no-op.
  await page.waitForFunction(() => "Viper" in window, undefined, { timeout: 30_000 });
  // The panel reopens by itself after a reload in the same tab (remembered state): click only when closed.
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const panel = page.locator("#viper-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("transform", OPEN);
  const frame = page.frameLocator("#viper-panel iframe");
  await expect(frame.getByPlaceholder(/Viper/)).toBeEditable({ timeout: 30_000 });
  return frame;
}

async function ask(frame: FrameLocator, text: string): Promise<void> {
  const input = frame.getByPlaceholder(/Viper/);
  const send = frame.locator('form button[type="submit"]');
  // Text typed before hydration is dropped; an enabled send button proves React holds it.
  await expect(async () => {
    await input.fill(text);
    await expect(send).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await send.click();
  await expect(frame.getByText(text, { exact: true })).toBeVisible({ timeout: 10_000 });
}

test("panel opens from the workspace header and answers a read question", async ({ page }) => {
  const frame = await openPanel(page);
  await ask(frame, READ_QUESTION);
  await expect(frame.getByText(READ_EXPECT).first()).toBeVisible();
  // Not getByRole("alert"): Next's route announcer is also an alert region.
  await expect(frame.getByText(/Terjadi masalah/i)).toHaveCount(0);

  // History survives a full reload (served by GET /api/v1/conversations, not iframe memory). No model call.
  await page.reload();
  const again = await openPanel(page);
  await again.getByRole("button", { name: /Riwayat/ }).first().click();
  const drawer = again.getByRole("dialog");
  await drawer.getByText(READ_QUESTION).first().click();
  await expect(again.getByText(READ_EXPECT).first()).toBeVisible({ timeout: 30_000 });
});

test("write action stops at approval and reject leaves data untouched", async ({ page }) => {
  const frame = await openPanel(page);
  await ask(frame, WRITE_REQUEST);
  const card = frame.getByRole("alert").filter({ has: frame.getByRole("button", { name: /Tolak/ }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /Tolak/ }).click();
  await expect(card).toBeHidden();
  // The engine reports the rejection back to the model, which then confirms nothing was created.
  await expect(frame.getByText(/tolak|batal|tidak (jadi )?dibuat|tidak dijalankan/i).last()).toBeVisible();
});

test("closing the panel restores the host layout", async ({ page }) => {
  const frame = await openPanel(page);
  await frame.getByRole("button", { name: "Tutup panel" }).click();
  await expect(page.locator("#viper-panel")).not.toHaveCSS("transform", OPEN);
});

test("read_page: a greeting never reads the page; a question about the page does", async ({ page }) => {
  const frame = await openPanel(page);
  await ask(frame, "halo");
  await expect(frame.getByText(/halo|hai|bantu/i).nth(1)).toBeVisible();
  await expect(frame.getByText("Membaca halaman ini")).toHaveCount(0);

  await ask(frame, "Aplikasi apa saja yang tercantum di halaman ini?");
  await expect(frame.getByText("Membaca halaman ini")).toBeVisible();
  // The launchpad lists these apps; the answer can only know them by reading the page.
  await expect(frame.getByText(/Margin|Markin|Workin/).last()).toBeVisible();
  await expect(frame.getByText(/Terjadi masalah/i)).toHaveCount(0);
});
