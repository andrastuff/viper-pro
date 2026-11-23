import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Mirror the Dockerfile's standalone asset copies into generated .next output only.
const standalone = path.resolve(".next/standalone");
if (!fs.existsSync(path.join(standalone, "server.js"))) throw new Error("Run npm run build before the offline browser smoke");
fs.cpSync("public", path.join(standalone, "public"), { recursive: true });
fs.cpSync(".next/static", path.join(standalone, ".next/static"), { recursive: true });
process.env.HOSTNAME = "127.0.0.1";
process.env.PORT = process.env.E2E_OFFLINE_PORT ?? "3399";
await import(pathToFileURL(path.join(standalone, "server.js")).href);
