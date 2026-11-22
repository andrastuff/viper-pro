import type { Page, Locator } from "playwright-core";
import type { PageSnapshot, SnapshotElement } from "./snapshot.js";
import { getSecretValue } from "../secrets/vault.js";
import { checkUrl } from "../guard.js";
import { evaluateActionRisk } from "./policy.js";

export interface BrowserActionStep {
  readonly type: "goto" | "click" | "fill" | "type" | "select" | "check" | "press" | "hover" | "scroll" | "wait" | "back" | "forward" | "reload";
  readonly ref?: string | undefined;
  readonly selector?: string | undefined;
  readonly value?: string | undefined;
  readonly secretRef?: string | undefined;
  readonly key?: string | undefined;
  readonly dy?: number | undefined;
  readonly url?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly confirmed?: boolean | undefined;
}

export interface ActionResult {
  readonly stepIndex: number;
  readonly type: string;
  readonly success: boolean;
  readonly error?: string | undefined;
}

function resolveLocator(page: Page, step: BrowserActionStep, snapshot?: PageSnapshot): { locator: Locator; el?: SnapshotElement } {
  if (step.ref && snapshot) {
    const el = snapshot.elements.find((e) => e.ref === step.ref);
    if (!el) throw new Error(`STALE_REF: Element '${step.ref}' not found in current snapshot`);
    return { locator: page.locator(el.selector).first(), el };
  }
  if (step.selector) {
    return { locator: page.locator(step.selector).first() };
  }
  throw new Error("Action requires either 'ref' or 'selector'");
}

async function executeNavAction(page: Page, step: BrowserActionStep): Promise<void> {
  const timeout = step.timeoutMs || 30000;
  if (step.type === "goto" && step.url) {
    await checkUrl(step.url);
    await page.goto(step.url, { timeout, waitUntil: "domcontentloaded" });
  } else if (step.type === "back") {
    await page.goBack({ timeout });
  } else if (step.type === "forward") {
    await page.goForward({ timeout });
  } else if (step.type === "reload") {
    await page.reload({ timeout });
  }
}

function assertActionSafety(step: BrowserActionStep, el?: SnapshotElement): void {
  if (!el || step.confirmed) return;
  const risk = evaluateActionRisk(step.type, el.name, el.role);
  if (risk.risk === "requires_approval") {
    throw new Error(`CONSEQUENTIAL_ACTION_REQUIRES_APPROVAL: ${risk.reason}. Specify 'confirmed: true' in the action to proceed.`);
  }
}

async function executeFill(locator: Locator, step: BrowserActionStep, page: Page): Promise<void> {
  const text = step.secretRef ? getSecretValue(step.secretRef, page.url()) || "" : step.value || "";
  await locator.fill(text, { timeout: step.timeoutMs || 10000 });
}

async function executeInputAction(page: Page, step: BrowserActionStep, snapshot?: PageSnapshot): Promise<void> {
  const { locator, el } = resolveLocator(page, step, snapshot);
  assertActionSafety(step, el);
  const timeout = step.timeoutMs || 10000;
  if (step.type === "click") {
    await locator.click({ timeout });
  } else if (step.type === "fill") {
    await executeFill(locator, step, page);
  } else if (step.type === "type") {
    await locator.type(step.value || "", { timeout });
  } else if (step.type === "select") {
    await locator.selectOption(step.value || "", { timeout });
  } else if (step.type === "check") {
    await locator.check({ timeout });
  } else if (step.type === "hover") {
    await locator.hover({ timeout });
  }
}

async function executeMiscAction(page: Page, step: BrowserActionStep): Promise<void> {
  if (step.type === "press" && step.key) {
    await page.keyboard.press(step.key);
  } else if (step.type === "scroll") {
    await page.mouse.wheel(0, step.dy || 300);
  } else if (step.type === "wait") {
    await page.waitForTimeout(Math.min(step.timeoutMs || 1000, 10000));
  }
}

export async function executeStep(page: Page, step: BrowserActionStep, snapshot?: PageSnapshot): Promise<void> {
  if (["goto", "back", "forward", "reload"].includes(step.type)) {
    return executeNavAction(page, step);
  }
  if (["click", "fill", "type", "select", "check", "hover"].includes(step.type)) {
    return executeInputAction(page, step, snapshot);
  }
  return executeMiscAction(page, step);
}
