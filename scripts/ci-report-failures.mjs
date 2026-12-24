// node scripts/ci-report-failures.mjs <tap file>  Turns failing tests into GitHub annotations, readable without the full log.
import fs from "node:fs";

const lines = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/);
const escape = text => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
let reported = 0;
for (let i = 0; i < lines.length && reported < 9; i++) {
  if (!/^\s*not ok \d+/.test(lines[i])) continue;
  const detail = lines.slice(i, i + 24).map(line => line.trim()).filter(Boolean).join("\n").slice(0, 1200);
  console.log(`::error title=Failed test::${escape(detail)}`);
  reported++;
}
