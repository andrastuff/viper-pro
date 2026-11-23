import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const spec = pkg.dependencies["viper-engine"];
const installed = lock.packages["node_modules/viper-engine"];
if (lock.packages[""].dependencies["viper-engine"] !== spec || !installed || installed.link) throw new Error("Engine must be an installed, locked package, not a sibling symlink");
if (Object.keys(lock.packages).some(name => name.startsWith("../"))) throw new Error("Lock contains an external checkout");
if (spec.startsWith("file:vendor/")) {
  const file = spec.slice(5); const resolved = path.resolve(file);
  if (path.dirname(resolved) !== path.resolve("vendor") || !file.endsWith(".tgz")) throw new Error("Invalid artifact path");
  const integrity = `sha512-${createHash("sha512").update(fs.readFileSync(resolved)).digest("base64")}`;
  if (installed.integrity !== integrity) throw new Error("Engine artifact differs from package-lock; prepare it again");
} else if (!/^npm:@devduluin\/viper-engine@\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(spec)) {
  throw new Error("Engine registry version must be exact; latest/ranges are not allowed");
}
console.log(`Distribution lock verified: ${spec}`);
