export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export const succeeded = (result) => result.status === "completed" && result.grade.pass === true;

export function summarize(results) {
  const measured = results.filter((result) => result.status !== "error");
  const metric = (pick) => {
    const values = measured.map(pick).filter(Number.isFinite);
    return values.length ? { min: Math.min(...values), median: median(values), max: Math.max(...values) } : null;
  };
  const passed = results.filter(succeeded).length;
  const statuses = Object.fromEntries([...new Set(results.map((result) => result.status))]
    .map((status) => [status, results.filter((result) => result.status === status).length]));
  return {
    runs: results.length, passed, fixturePassed: results.filter((result) => result.grade.pass === true).length, statuses,
    measuredRuns: measured.length, seconds: metric((r) => r.seconds), calls: metric((r) => r.usage.calls),
    input: metric((r) => r.usage.input), output: metric((r) => r.usage.output), cacheRead: metric((r) => r.usage.cacheRead),
    cacheWrite: metric((r) => r.usage.cacheWrite), toolCalls: metric((r) => r.toolCalls), rereads: metric((r) => r.rereads),
    prefixBreaks: metric((r) => r.prefixBreaks),
    inputPerSuccess: passed && measured.length === results.length
      ? Math.round(measured.reduce((sum, result) => sum + result.usage.input, 0) / passed) : null,
  };
}
