import fs from "node:fs/promises";
import path from "node:path";
import { resolveProfileHome } from "../config/profile.js";
import { FolderWatcher } from "./folder-watcher.js";

/**
 * Opt-in: VIPER_WATCH_DIRS (paths separated by the OS path delimiter). New business documents are only
 * listed in `<profile state>/watch-inbox.jsonl`; moving, renaming or extracting them is left to an approved agent run.
 */
export function startFolderWatcher(env: NodeJS.ProcessEnv = process.env): FolderWatcher | undefined {
  const dirs = (env.VIPER_WATCH_DIRS ?? "").split(path.delimiter).map(value => value.trim()).filter(Boolean).map(value => path.resolve(value));
  if (dirs.length === 0) return undefined;
  const inbox = path.join(resolveProfileHome({ env }).stateDir, "watch-inbox.jsonl");
  const watcher = new FolderWatcher({ dirs, onFile: async file => {
    await fs.mkdir(path.dirname(inbox), { recursive: true });
    await fs.appendFile(inbox, `${JSON.stringify(file)}\n`, { mode: 0o600 });
    console.log(JSON.stringify({ event: "watch_file", kind: file.kind, name: file.name }));
  } });
  watcher.start();
  return watcher;
}
