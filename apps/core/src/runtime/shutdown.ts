/** Close every owned resource once, even if an earlier cleanup fails. */
export function createShutdown(cleanup: () => (() => Promise<unknown> | unknown)[]) {
  let closing: Promise<void> | undefined;
  return () => closing ??= (async () => {
    const results = [];
    for (const work of cleanup()) {
      try { await work(); } catch (error) { results.push(error); }
    }
    if (results.length) throw new Error("Pro shutdown failed");
  })();
}
