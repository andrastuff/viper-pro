// node scripts/ci-report-failures.mjs [--tail] <file>  --tail reports the last lines of any log. Otherwise turns failing tests into GitHub annotations, readable without the full log.
import fs from "node:fs";

const tail = process.argv[2] === "--tail";
const lines = fs.readFileSync(process.argv[tail ? 3 : 2], "utf8").split(/\r?\n/);
const escape = text => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
if (tail) console.log(`::error title=Last lines::${escape(lines.join("\n").trimEnd().slice(-3000))}`);
let reported = tail ? 9 : 0;
for (let i = 0; i < lines.length && reported < 9; i++) {
  if (!/^\s*not ok \d+/.test(lines[i])) continue;
  const detail = lines.slice(i, i + 24).map(line => line.trim()).filter(Boolean).join("\n").slice(0, 1200);
  console.log(`::error title=Failed test::${escape(detail)}`);
  reported++;
}
