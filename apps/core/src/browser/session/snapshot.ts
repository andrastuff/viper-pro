import type { Page } from "playwright-core";
import { redactSecrets } from "../secrets/redact.js";

export interface SnapshotElement {
  readonly ref: string;
  readonly role: string;
  readonly name: string;
  readonly selector: string;
  readonly value?: string | undefined;
  readonly disabled?: boolean | undefined;
}

export interface PageSnapshot {
  readonly url: string;
  readonly title: string;
  readonly elements: readonly SnapshotElement[];
  readonly textExcerpt: string;
  readonly errors: readonly string[];
  readonly failedRequests: readonly string[];
  readonly capturedAt: number;
}

interface RawElement {
  role: string;
  name: string;
  selector: string;
  value?: string;
  disabled?: boolean;
}

const EXTRACT_SCRIPT = `
(() => {
  const elements = [];
  const query = 'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="checkbox"], [role="combobox"]';
  const nodes = Array.from(document.querySelectorAll(query)).slice(0, 100);

  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const isVisible = el.offsetWidth > 0 && el.offsetHeight > 0 && window.getComputedStyle(el).visibility !== 'hidden';
    if (!isVisible) continue;

    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    let role = el.getAttribute('role') || tag;
    if (tag === 'input') {
      if (type === 'checkbox') role = 'checkbox';
      else if (type === 'submit' || type === 'button') role = 'button';
      else role = 'textbox';
    } else if (tag === 'textarea') {
      role = 'textbox';
    } else if (tag === 'a') {
      role = 'link';
    }

    const name = el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || '';
    const cleanName = name.trim().slice(0, 80);
    const isPassword = type === 'password';
    let val = el.value !== undefined ? String(el.value).slice(0, 50) : undefined;
    if (isPassword && val) val = '••••••';

    let selector = tag;
    if (el.id) selector = '#' + el.id;
    else if (el.name) selector = tag + '[name="' + el.name + '"]';
    else if (cleanName) selector = tag + ':has-text("' + cleanName.slice(0, 20) + '")';

    elements.push({
      role,
      name: cleanName,
      selector,
      value: val,
      disabled: el.disabled || el.getAttribute('aria-disabled') === 'true'
    });
  }
  return elements;
})()
`;

export async function captureSnapshot(
  page: Page,
  errors: readonly string[] = [],
  failedRequests: readonly string[] = [],
): Promise<PageSnapshot> {
  const url = page.url();
  const title = await page.title().catch(() => "");
  const rawList = (await page.evaluate(EXTRACT_SCRIPT).catch(() => [])) as RawElement[];

  const elements: SnapshotElement[] = rawList.map((item, idx) => ({
    ref: `e${idx + 1}`,
    role: item.role,
    name: redactSecrets(item.name),
    selector: item.selector,
    ...(item.value ? { value: redactSecrets(item.value) } : {}),
    ...(item.disabled ? { disabled: true } : {}),
  }));

  const rawText = await page.evaluate(() => {
    return (document.body?.innerText || "").trim().slice(0, 3000);
  }).catch(() => "");

  return {
    url,
    title,
    elements,
    textExcerpt: redactSecrets(rawText),
    errors,
    failedRequests,
    capturedAt: Date.now(),
  };
}
