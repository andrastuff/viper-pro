# Agents built in Settings

The administrator (the owner account) builds agents in **Settings → Agents → My agents**. No code is needed for a new agent.
The analyst (`src/analyst`, see `analyst.md`) is separate and unchanged: it keeps its fixed tools, prompt and policy.

## What an agent is

An agent is its own Viper account (`agent-<uuid>`), with its own chats, workspace folder and optional Telegram bot.
Its definition is one row in `viper_pro.settings` (`agent.definition.<actorId>`):

| Field | Meaning |
|---|---|
| `instructions` | the agent role, appended to Viper's base prompt |
| `tools` | the ticked tools; nothing else can be listed or called |
| `tier` | `parent` follows the owner's model, or `fast` / `balanced` / `deep` |
| `subAgents` | profiles from Agent team the agent may start; empty = none |
| `openGroups` | every member of a group activated with `/aktifkan` may use the bot |

Changes apply to the next message. A missing or broken definition gives the agent no tools.

## Where the limits are enforced

1. `server/os-mcp-server.ts` registers only the ticked tools for the agent's credential.
2. `runtime/engine-options.ts` rejects every other tool, and every external MCP server, in all autonomy modes.
   A ticked tool still follows the normal approval rules.
3. Sub-agents run as the agent's own account, so they never get a tool the agent lacks. The list of offered
   profiles is narrowed in `custom-agents/prompt.ts`; that part is a choice, not a security boundary.

Tools marked **server access** (shell, processes, git, jobs, ...) work on the host. One ticked host tool gives the agent
host access; without one it works in its own folder and code runs only in Docker. Agents never use the owner's folder.

## Model

An agent follows the owner's current model. Personal subscription logins (ChatGPT, Antigravity) belong to one person,
so an agent then falls back to a provider with an API key.

## Telegram

Paste a token from @BotFather, create the Start link and press Start: that person becomes the bot's controller. Only then
can other user IDs be added. The bot starts without a restart. A bot can belong to one account only.

## Deleting

Deleting stops the bot, revokes its tokens and disables the account. Stored chats and files stay on the server.

## Limits

Agents can only use tools that already exist in Viper. A connection to a new kind of system needs a tool written once;
after that every agent can tick it. External MCP servers of the owner are not offered to agents yet.
