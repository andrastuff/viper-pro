export interface TddRunResult {
  readonly passed: boolean;
  readonly output: string;
}

export interface TddHarnessResult {
  readonly ok: boolean;
  readonly reproducedFailure: boolean;
  readonly attempts: number;
  readonly passedOnAttempt?: number;
  readonly lastOutput: string;
}

/**
 * Test-First Self-Correction Harness:
 * 1. Verifies the target test initially fails (Red) when `requireInitialFail` is true.
 * 2. Iterates `applyPatch(attempt, lastFailureOutput)` -> `runTests()` up to `maxAttempts` until Green.
 */
export async function runTddSelfCorrection(options: {
  readonly maxAttempts?: number;
  readonly requireInitialFail?: boolean;
  readonly runTests: () => Promise<TddRunResult>;
  readonly applyPatch: (attempt: number, failureOutput: string) => Promise<void>;
}): Promise<TddHarnessResult> {
  const maxAttempts = Math.max(1, Math.min(10, options.maxAttempts ?? 3));
  const initial = await options.runTests();
  if (initial.passed) {
    if (options.requireInitialFail) {
      return {
        ok: false,
        reproducedFailure: false,
        attempts: 0,
        lastOutput: "Test already passed before patch; failing reproduction required first.",
      };
    }
    return { ok: true, reproducedFailure: false, attempts: 0, lastOutput: initial.output };
  }

  let lastOutput = initial.output;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await options.applyPatch(attempt, lastOutput);
    const check = await options.runTests();
    lastOutput = check.output;
    if (check.passed) {
      return {
        ok: true,
        reproducedFailure: true,
        attempts: attempt,
        passedOnAttempt: attempt,
        lastOutput,
      };
    }
  }

  return {
    ok: false,
    reproducedFailure: true,
    attempts: maxAttempts,
    lastOutput,
  };
}
