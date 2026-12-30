// Owner account tools on this machine (PLAN-AUTH-ONBOARDING). Run from the repo root:
//   npm run account -- token create <label>     API token for an agent or script (shown once; send as Bearer)
//   npm run account -- token list               active API tokens (id, label, last used)
//   npm run account -- token revoke <id>        revoke one (id from the list)
//   npm run account -- reset-password           new random password for the owner; signs out all browser sessions
//   npm run account -- analyst create <telegram user id> <name>   locked analyst account with its own bot (docs/analyst.md);
//                                               the bot token comes from VIPER_ANALYST_BOT_TOKEN, never from an argument
//   npm run account -- analyst list             analyst accounts and their bots
//   npm run account -- analyst disable <id>     removes the bot and disables the account; restart core afterwards
//   npm run account -- analyst adopt <id>       the same account becomes an agent (same prompt, tools, bot and chats)
//   npm run account -- analyst release <id>     undoes adopt; restart core after either
// Needs shell access to this machine and the database from the root .env: that is the trust boundary.
import "../src/runtime/quiet-warnings.ts"; // first: hides the node:sqlite ExperimentalWarning
import { randomBytes } from "node:crypto";
import { parseProDatabaseConfig } from "../src/config/database.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { AuthStore } from "../src/auth/store.ts";
import { SecretBox } from "../src/auth/crypto.ts";
import { adoptAnalyst, createAnalyst, disableAnalyst, listAnalysts, releaseAnalyst } from "../src/analyst/account.ts";
import { AgentRegistry } from "../src/custom-agents/registry.ts";
import { TelegramApi } from "../src/channels/telegram/api.ts";
import { TelegramConnections } from "../src/channels/telegram/connections.ts";

const [command, sub, arg, ...rest] = process.argv.slice(2);
const pool = await openProDatabase(parseProDatabaseConfig(process.env));
const store = new AuthStore(pool);
const usage = "usage: account token create <label> | token list | token revoke <id> | reset-password | analyst create <telegram user id> <name> | analyst list | analyst disable <id> | analyst adopt <id> | analyst release <id>";

/** Same key as core (auth/bootstrap.ts), so core can open what is sealed here. */
function secretBox() {
  const own = process.env.VIPER_SECRET_KEY?.trim(), cursor = process.env.VIPER_CURSOR_SECRET ?? "";
  if (!own && !/^(?:[a-fA-F0-9]{2}){32,256}$/.test(cursor)) throw new Error("Invalid VIPER_CURSOR_SECRET");
  return new SecretBox(own || Uint8Array.from(Buffer.from(cursor, "hex")));
}

async function analyst() {
  const deps = { store, connections: new TelegramConnections(store, secretBox()) };
  if (sub === "create" && arg && rest.length) {
    const botToken = process.env.VIPER_ANALYST_BOT_TOKEN?.trim();
    if (!botToken) throw new Error("Set VIPER_ANALYST_BOT_TOKEN to the token of a new bot from @BotFather.");
    const made = await createAnalyst(deps, new TelegramApi(botToken), { name: rest.join(" "), botToken, telegramUserId: Number(arg) });
    console.log(`Analyst account ${made.accountId} with bot @${made.bot} is ready. Restart core, add the bot to the group, then send /aktifkan there.`);
    if (!made.readsAllGroupMessages) console.log("Group privacy is on: members must mention the bot or reply to it (@BotFather > Bot Settings > Group Privacy).");
  } else if (sub === "list") {
    const found = await listAnalysts(deps);
    if (!found.length) console.log("No analyst accounts.");
    for (const item of found) console.log(`${item.accountId}  @${item.bot}  ${item.name}`);
  } else if (sub === "disable" && arg) {
    const registry = new AgentRegistry(store);
    await registry.load();
    const adopted = registry.byAccount(arg);
    await disableAnalyst(deps, arg);
    if (adopted) await registry.remove(adopted.actorId);
    console.log(`Disabled ${arg}. Restart core to stop its bot.`);
  } else if ((sub === "adopt" || sub === "release") && arg) {
    const registry = new AgentRegistry(store);
    await registry.load();
    if (sub === "adopt") await adoptAnalyst(deps, registry, arg);
    else await releaseAnalyst(deps, registry, arg);
    console.log(`${sub === "adopt" ? "Adopted" : "Released"} ${arg}. Restart core to apply.`);
  } else { console.error(usage); process.exitCode = 1; }
}

async function main() {
  const owner = await store.owner();
  if (!owner) throw new Error("No owner yet: finish the setup in the browser first (npm run dev).");
  if (command === "analyst") return analyst();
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
