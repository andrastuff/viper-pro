import type { Diagnostic, TestFailure } from "./project-check.js";

const PYTEST_FAILED = /^FAILED\s+([^\s]+)(?:\s+-\s+(.*))?$/;
const PYTEST_STAT = /(\d+)\s+(passed|failed|errors?|skipped|xfailed|xpassed)\b/gi;
const VITEST_TEXT_FAIL = /^\s*(?:FAIL|×)\s+(.+)$/;
const ESLINT_LINE = /^\s*(\d+):(\d+)\s+(error|warning)\s+(.+?)\s{2,}([@a-z0-9/_-]+)\s*$/i;

function parseJsonAt(text: string, token: "{" | "["): unknown {
  const index = text.indexOf(token);
  if (index < 0) return undefined;
  try { return JSON.parse(text.slice(index)); } catch { return undefined; }
}

export function parsePytest(output: string, limit = 25) {
  const summary: Record<string, number> = {};
  const failures: TestFailure[] = [];
  for (const line of output.split(/\r?\n/)) {
    const failed = PYTEST_FAILED.exec(line.trim());
    if (failed && failures.length < limit) {
      failures.push({ name: failed[1]!.slice(0, 200), detail: (failed[2] ?? "").slice(0, 1000) });
      continue;
    }
    // "=== 1 failed, 2 passed in 0.1s ===" normally, "1 failed, 2 passed in 0.1s" with -q (which we use).
    if (!/\b\d+ (?:passed|failed|errors?|skipped)\b.*\bin \d+(?:\.\d+)?s\b/.test(line)) continue;
    for (const m of line.matchAll(PYTEST_STAT)) summary[m[2]!.toLowerCase().replace(/s$/, "")] = Number(m[1]);
  }
  return { summary, failures };
}

interface VitestReport {
  numTotalTests?: number; numPassedTests?: number; numFailedTests?: number;
  testResults?: readonly { name?: string; assertionResults?: readonly { fullName?: string; title?: string; status?: string; failureMessages?: readonly string[] }[] }[];
}

export function parseVitest(output: string, limit = 25) {
  const parsed = parseJsonAt(output, "{") as VitestReport | undefined;
  if (parsed && typeof parsed.numTotalTests === "number") {
    const summary = { tests: parsed.numTotalTests, pass: parsed.numPassedTests ?? 0, fail: parsed.numFailedTests ?? 0 };
    const failures = (parsed.testResults ?? []).flatMap(suite =>
      (suite.assertionResults ?? []).filter(a => a.status === "failed").map(item => ({
        name: (item.fullName || item.title || suite.name || "unknown").slice(0, 200),
        detail: (item.failureMessages ?? []).join("\n").slice(0, 1500),
      }))).slice(0, limit);
    return { summary, failures };
  }
  const failures: TestFailure[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = VITEST_TEXT_FAIL.exec(line);
    if (m && failures.length < limit) failures.push({ name: m[1]!.trim().slice(0, 200), detail: "" });
  }
  return { summary: { fail: failures.length }, failures };
}

interface EslintFile {
  filePath?: string; messages?: readonly { line?: number; column?: number; severity?: number; ruleId?: string | null; message?: string }[];
}

export function parseEslint(output: string, limit = 60): Diagnostic[] {
  const files = parseJsonAt(output, "[");
  if (Array.isArray(files)) {
    return (files as EslintFile[]).flatMap(file => (file.messages ?? []).map(msg => ({
      file: (file.filePath ?? "").replace(/\\/g, "/"), line: msg.line ?? 0, column: msg.column ?? 0,
      code: msg.ruleId ?? (msg.severity === 2 ? "error" : "warning"), message: (msg.message ?? "").slice(0, 400),
    }))).slice(0, limit);
  }
  const found: Diagnostic[] = [];
  let currentFile = "";
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^(?:[A-Za-z]:)?[^:\s].*\.[A-Za-z0-9]+$/.test(trimmed)) { currentFile = trimmed.replace(/\\/g, "/"); continue; }
    const m = ESLINT_LINE.exec(line);
    if (m && found.length < limit) found.push({ file: currentFile, line: Number(m[1]), column: Number(m[2]), code: m[5]!, message: m[4]!.trim().slice(0, 400) });
  }
  return found;
}
