// Owner account tools on this machine (PLAN-AUTH-ONBOARDING). Run from the repo root:
//   npm run account -- token create <label>     API token for an agent or script (shown once; send as Bearer)
//   npm run account -- token list               active API tokens (id, label, last used)
//   npm run account -- token revoke <id>        revoke one (id from the list)
//   npm run account -- reset-password           new random password for the owner; signs out all browser sessions
// Needs shell access to this machine and the database from the root .env: that is the trust boundary.
import "../src/runtime/quiet-warnings.ts"; // first: hides the node:sqlite ExperimentalWarning
import { randomBytes } from "node:crypto";
import { parseProDatabaseConfig } from "../src/config/database.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { AuthStore } from "../src/auth/store.ts";

const [command, sub, arg] = process.argv.slice(2);
const pool = await openProDatabase(parseProDatabaseConfig(process.env));
const store = new AuthStore(pool);
const usage = "usage: account token create <label> | token list | token revoke <id> | reset-password";

async function main() {
  const owner = await store.owner();
  if (!owner) throw new Error("No owner yet: finish the setup in the browser first (npm run dev).");
  if (command === "token" && sub === "create" && arg) {
    if (!/^[\w .-]{1,60}$/.test(arg)) throw new Error("Label: 1-60 letters, digits, space, . _ -");
    const issued = await store.issue(owner.id, "api", arg);
    console.log(`API token for "${arg}" (shown only now; store it safely):\n\n  ${issued.token}\n\nUse: Authorization: Bearer <token>`);
  } else if (command === "token" && sub === "list") {
    const tokens = await store.apiTokens(owner.id);
    if (!tokens.length) console.log("No API tokens.");
    for (const t of tokens) console.log(`${t.id}  ${(t.label ?? "").padEnd(24)} created ${t.createdAt.toISOString().slice(0, 10)}  last used ${t.lastUsedAt?.toISOString().slice(0, 16) ?? "never"}`);
  } else if (command === "token" && sub === "revoke" && arg) {
    console.log((await store.revokeApiToken(owner.id, arg)) ? `Revoked ${arg}.` : `No active token ${arg}.`);
  } else if (command === "reset-password") {
    const password = randomBytes(12).toString("base64url");
    await store.setPassword(owner.id, password);
    console.log(`New password for ${owner.email ?? owner.username}:\n\n  ${password}\n\nAll browser sessions were signed out. Change it after signing in.`);
  } else {
    console.error(usage); process.exitCode = 1;
  }
}

try { await main(); } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
finally { await pool.end(); }
