# Agents built in Settings

The administrator (the owner account) builds agents in **Settings → Agents → My agents**. No code is needed for a new agent.
The template **Analis Data** gives an agent the analyst tools (`src/analyst`, see `analyst.md`) plus memory, earlier chats, web and
schedules. `npm run account -- analyst adopt <id>` turns an old analyst account into an agent with exactly the prompt and tools it had.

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

## Memory, earlier chats and schedules

These are ticked like any other tool and never leave the agent's own account:

| Tools | What they reach |
|---|---|
| `viper_memory_search`, `viper_memory_suggest` | notes of this agent; they apply in all its chats, groups included |
| `conversation_recent`, `conversation_search`, `conversation_read` | chats of this agent, limited by where the question is asked |
| `schedule_*` | schedules of this agent, limited in the same way |

A suggestion stores nothing. After the answer the bot sends a card with **Simpan** / **Tolak** that only the bot's controller
can decide; in Settings the administrator saves, adds and deletes notes under **Agent memory**.

Which chats a run may see is decided in `custom-agents/reach.ts` from the run id the engine sends, never from an argument:

- a group: its own chats only, also those from before `/new`; it cannot learn that another chat exists
- the controller's private chat and the administrator's test chat: every chat of the agent
- a sub-agent: what the chat that started it may see; an unknown run: nothing

A schedule belongs to the chat it is asked in and its result is posted there. Creating one needs the controller's approval.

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
