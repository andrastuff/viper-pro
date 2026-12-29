import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { modelCatalog } from './model-catalog-fixture';
const output = JSON.parse(fs.readFileSync(path.resolve('e2e/chart-fixture.json'), 'utf8'));
const fixtureUrl = `http://localhost:${process.env.E2E_OFFLINE_PORT ?? '3399'}`;
const title = output.charts[0].title as string;

function stream() {
  const messages = [
    { id: 'a', role: 'assistant', content: [], toolCalls: [{ id: 'plot', name: 'os__skill_execute', arguments: {} }] },
    { id: 'result', role: 'tool', toolCallId: 'plot', outcome: 'success', content: [{ type: 'json', data: { kind: 'viper_skill_result_v1', parsedOutput: output } }] },
    { id: 'final', role: 'assistant', content: [{ type: 'text', text: 'Grafik hasil perhitungan Python.' }] },
  ];
  return [{ type: 'run.started', payload: {} }, ...messages.map(message => ({ type: 'message.completed', payload: { message } })), { type: 'run.completed', payload: {} }]
    .map((event, index) => `id: ${index + 1}\ndata: ${JSON.stringify({ ...event, runId: 'r', sequence: index + 1 })}\n\n`).join('');
}
for (const embed of [false, true]) test(`Python charts: ${embed ? 'embed' : 'full page'} renders without image URLs`, async ({ page }, info) => {
  const errors: string[] = [], unsafe: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().includes('/charts/') || request.url().includes('evil.invalid')) unsafe.push(request.url()); });
  await page.context().addCookies([{ name: 'APP_TOKEN', value: 'offline-fixture', domain: 'localhost', path: '/' }]);
  await page.route('**/api/me', route => route.fulfill({ json: { name: 'Ardi' } }));
  await page.route('**/viper-api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: modelCatalog });
    if (url.pathname.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: stream() });
    if (url.pathname.endsWith('/runs')) return route.fulfill({ status: 202, json: { runId: 'r', conversationId: 'c', status: 'queued', revision: 1 } });
    if (route.request().method() === 'POST' && url.pathname.endsWith('/conversations')) return route.fulfill({ status: 201, json: { schemaVersion: 1, conversationId: 'c', revision: 1, messages: [] } });
    return route.fulfill({ json: { schemaVersion: 1, items: [], hasMore: false, conversationId: 'c', revision: 1, messages: [] } });
  });
  if (embed) {
    await page.route('http://localhost:3003/chart-fixture', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><button data-viper-toggle>Ask Viper</button><script src="${fixtureUrl}/embed/v1.js" data-app="fixture" data-mode="push" data-width="440"></script></body></html>` }));
    await page.goto('http://localhost:3003/chart-fixture');
    await expect(page.locator('html')).toHaveAttribute('data-viper-ready', '');
    await page.getByRole('button', { name: 'Ask Viper' }).click();
  } else await page.goto('/chat');
  const view = embed ? page.frameLocator('#viper-panel iframe') : page;
  await view.getByRole('textbox', { name: 'Tanya Viper' }).fill('Buat grafik dari data fixture');
  await view.getByRole('button', { name: 'Kirim', exact: true }).click();
  // The card moves from the live view to the finished answer when the run completes; use it only after that.
  await expect(view.getByText(/^Selesai dalam/)).toBeVisible();
  const chart = view.getByRole('region', { name: title });
  await expect(chart.getByRole('img', { name: title })).toBeVisible();
  await chart.screenshot({ path: info.outputPath(embed ? 'chart-embed.png' : 'chart-full.png') });
  await chart.getByRole('button', { name: 'Tabel', exact: true }).click();
  await expect(chart.getByRole('table')).toContainText('230');
  await chart.getByRole('button', { name: 'Grafik', exact: true }).click();
  const download = page.waitForEvent('download');
  await chart.getByRole('button', { name: 'CSV', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  const frame = embed ? page.frames().find(frame => frame.url().includes('/embed?'))! : page.mainFrame();
  expect(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]); expect(unsafe).toEqual([]);
});
