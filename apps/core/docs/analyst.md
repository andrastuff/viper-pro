# Analyst accounts

An analyst account is a second Viper account with its own Telegram bot. It answers data questions and can do nothing else.
One core process serves both the owner's bot and the analyst bot.

## What it can do

| Tool | Limit |
| --- | --- |
| `analyst_schema` | lists the tables/views the database user may read |
| `analyst_query` | one read-only statement, with a row, size and time limit |
| `analyst_report` | builds an Excel or PDF file |
| `analyst_email` | sends text and reports it built itself, to any address |

The lock is enforced twice: the MCP server registers only these tools for the account, and the engine policy rejects every
other tool name in all autonomy modes, including `/penuh`. Shell, files, Python, skills, chat history and external MCP
servers are not available. The account has its own workspace folder and its own history.

## Where the real boundaries are

- **Database rights are the boundary, not the SQL check.** The check refuses writes and stacked statements, and result columns
  named like secrets are hidden, but an alias can rename a column. Never grant tables or columns that hold passwords, PINs,
  OTPs, 2FA secrets, tokens or API keys. Grant views without them.
- **Group membership is access to the data.** Every member of an activated group may ask, and everyone in the group reads the
  answers. Keep the group private and let only the owner add members.
- **Email goes to any address.** A member can have a report sent outside the company. Each query, report and email is logged.
- **Results reach the model provider and Telegram**, including personal data that the views expose.
- Core itself may still run as root. Reports are then built by the unprivileged user `VIPER_ANALYST_REPORT_USER`; when that
  user does not exist, reports are refused rather than built as root.

## Setup

1. Create views without secret columns, and a user that may only read them. Restrict the host to the server's own address:

   ```sql
   CREATE USER 'viper_analyst'@'<server ip>' IDENTIFIED BY '<random password>' WITH MAX_USER_CONNECTIONS 5;
   GRANT SELECT ON <analyst schema>.* TO 'viper_analyst'@'<server ip>';
   ```

2. On Linux, when core runs as root: `useradd --system --shell /usr/sbin/nologin viper-report`.
3. Set `VIPER_ANALYST_DB_*` in the root `.env` (see `.env.example`). An incomplete configuration disables queries only.
4. Create a new bot with @BotFather and turn group privacy off, so that members do not have to mention the bot.
5. Create the account. The token is read from the environment, never from an argument:

   ```sh
   VIPER_ANALYST_BOT_TOKEN=... npm run account -- analyst create <your telegram user id> <name>
   ```

6. Restart core, add the bot to the group and send `/aktifkan`. Only the user id from step 5 can activate a group or use the
   bot in a private chat.

`npm run account -- analyst list` shows the accounts. `analyst disable <id>` removes the bot and disables the account; restart
core afterwards.
