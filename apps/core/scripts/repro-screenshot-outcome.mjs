// Diagnostic (temporary): why does a screenshot tool call end as "no confirmed outcome"?
// Rebuilds the MCP reply the OS server sends for duluin-home.png and runs it through the engine's own parsers,
// printing the exact error instead of the swallowed "unknown".
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const engine = path.resolve("node_modules/viper-engine/dist");
const load = (rel) => import(pathToFileURL(path.join(engine, rel)).href);
const { projectToolPayload } = await load("adapters/mcp/errors/payload.js");
const { parseMcpToolOutcome } = await load("contracts/mcp/parse-outcome.js");
const { parseContentBlock } = await load("contracts/messages/parse-content.js");

const png = fs.readFileSync(path.resolve("../../output/browser/duluin-home.png"));
const data = png.toString("base64");
console.log(`png bytes=${png.length} base64 chars=${data.length}`);

const structured = { path: "output/browser/duluin-home.png", url: "https://duluin.com/", title: "Duluin Group", downloads: [{ name: "duluin-home.png" }] };
const envelope = { isError: false, structuredContent: structured,
  content: [{ type: "text", text: "OS result attached." }, { type: "image", data, mimeType: "image/png" }] };

const step = (name, work) => { try { const value = work(); console.log(`OK   ${name}`); return value; } catch (error) { console.log(`FAIL ${name}: ${error?.message ?? error}`); return undefined; } };
step("parseContentBlock(image inline)", () => parseContentBlock({ type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data } }));
const projected = step("projectToolPayload", () => projectToolPayload(envelope));
if (projected) step("parseMcpToolOutcome(success)", () => parseMcpToolOutcome({ status: "success", ...projected }));
// Size sweep: find the largest image the parser accepts.
for (const kb of [16, 64, 128, 192, 256, 512, 1024]) {
  const slice = png.subarray(0, Math.min(png.length, kb * 1024)).toString("base64");
  const fixed = slice.length % 4 === 0 ? slice : slice.slice(0, slice.length - (slice.length % 4));
  try { parseContentBlock({ type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data: fixed } }); console.log(`size ${kb}KB: accepted`); }
  catch (error) { console.log(`size ${kb}KB: rejected (${error?.message ?? error})`); }
}
