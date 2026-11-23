/**
 * Node 22 marks node:sqlite as experimental and prints "ExperimentalWarning: SQLite is an experimental feature" on
 * every start. It is not actionable and worried new users in the launcher terminal, so only that one warning is
 * hidden; every other warning still prints. Import this first in an entry point (before viper-engine, which loads
 * node:sqlite).
 */
const emit = process.emitWarning.bind(process) as (...args: unknown[]) => void;
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning?.message;
  if (typeof text === "string" && text.includes("SQLite is an experimental feature")) return;
  emit(warning, ...rest);
}) as typeof process.emitWarning;
export {};
