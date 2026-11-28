import { expect, test, type Page } from "@playwright/test";

const baseURL = `http://localhost:${process.env.E2E_OFFLINE_PORT ?? "3399"}`;

function trackDocumentRequests(page: Page): string[] {
  const docs: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame() && request.url().startsWith(baseURL)) {
      docs.push(new URL(request.url()).pathname);
    }
  });
  return docs;
}

test("disagreeing /setup and /chat stop after one bounce and show the loop message", async ({ page }) => {
  const docs = trackDocumentRequests(page);
  const reports: unknown[] = [];
  await page.route("**/api/health", async (route) => {
    if (route.request().method() === "POST") reports.push(route.request().postDataJSON());
    await route.continue();
  });
  // Browser side says setup is done -> /setup tries to go to /chat.
  await page.route("**/api/setup-status", (route) => route.fulfill({ json: { needsSetup: false } }));
  // Server/proxy side disagrees -> /chat bounces straight back to /setup.
  await page.route("**/chat", (route) => route.fulfill({ status: 307, headers: { Location: `${baseURL}/setup` } }));

  await page.goto("/setup");
  await expect(page.getByText(/terus mengarahkan ulang|keeps redirecting/i)).toBeVisible();
  await page.waitForTimeout(600);
  expect(docs).toEqual(["/setup", "/chat", "/setup"]);
  expect(reports).toEqual([{ kind: "blocked", from: "/setup", to: "/chat", count: 1 }]);
});

test("disagreeing /login and /setup stop after one bounce and show the loop message", async ({ page }) => {
  const docs = trackDocumentRequests(page);
  const reports: unknown[] = [];
  await page.route("**/api/health", async (route) => {
    if (route.request().method() === "POST") reports.push(route.request().postDataJSON());
    await route.continue();
  });
  // /login sees phase=account -> tries to go to /setup.
  await page.route("**/api/setup-status", (route) => route.fulfill({ json: { needsSetup: true, phase: "account" } }));
  // /setup bounces straight back to /login.
  await page.route("**/setup", (route) => route.fulfill({ status: 307, headers: { Location: `${baseURL}/login` } }));

  await page.goto("/login");
  await expect(page.getByText(/terus mengarahkan ulang|keeps redirecting/i)).toBeVisible();
  await page.waitForTimeout(600);
  expect(docs).toEqual(["/login", "/setup", "/login"]);
  expect(reports).toEqual([{ kind: "blocked", from: "/login", to: "/setup", count: 1 }]);
});
