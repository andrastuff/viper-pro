import fs from "node:fs";
import path from "node:path";

/** Real path of the nearest existing ancestor (so a not-yet-created file is judged by where it would land). */
function realExisting(target: string): string {
  let current = path.resolve(target);
  const tail: string[] = [];
  for (;;) {
    try { return path.join(fs.realpathSync(current), ...tail.reverse()); }
    catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * True only when `target` is the workspace root or lies inside it, after resolving symlinks.
 * Compares path segments (not string prefixes), so a sibling like `/repo-evil` is not inside `/repo`.
 */
export function isInsideWorkspace(target: string, root: string): boolean {
  if (target.includes("\0")) return false;
  const rel = path.relative(realExisting(root), realExisting(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Files an in-browser editor has no business opening or writing: secrets, keys, and git/Viper internals. */
export function isSensitivePath(relativePath: string): boolean {
  const segments = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.some((segment) => segment === ".git" || segment === ".viper" || segment === ".ssh")) return true;
  const name = (segments.at(-1) ?? "").toLowerCase();
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name)) return true;
  return /\.(pem|key|p12|pfx)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(name);
}
