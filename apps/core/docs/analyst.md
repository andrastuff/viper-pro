# Analyst accounts

An analyst account is a second Viper account with its own Telegram bot. It answers data questions and can do nothing else.
One core process serves both the owner's bot and the analyst bot.

## What it can do

| Tool | Limit |
| --- | --- |
| `analyst_schema` | lists the tables/views the database user may read |
| `analyst_query` | one read-only statement, with a row, size and time limit |
| `analyst_report` | builds an Excel or PDF file |
| `analyst_design` | runs report code (Python, HTML, CSS, JavaScript) in a container and returns PDF, Excel, PowerPoint, Word or image files |
| `analyst_attachment` | opens a photo, PDF, Excel, CSV, Word, PowerPoint or text file that a user sent, up to 20 MB |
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
- **Design code runs in a container, never on the host.** Any group member can influence that code. The container has no network,
  mounts, capabilities or host variables, a read-only root, an unprivileged user, 1 GB of memory and 1 CPU, and is removed after
  each run. Core runs the SQL and copies the rows in; it checks the names, types and active content of the files that come back.
  The container shares the host kernel, so keep the kernel and Docker patched. One design runs at a time; code that hangs can
  keep the others waiting for up to 270 seconds.
- **Received files are untrusted.** Core compares only the first bytes and refuses macros; every parser runs in the container above.
  Files are kept in `.viper/analyst-inbox/<account>` under a random name, apart from the owner's `input/` folder, for 7 days and up
  to 500 MB per account. What the bot reads from a file reaches the model provider.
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
4. For `analyst_design` and `analyst_attachment`, build the sandbox image on the server and set `VIPER_ANALYST_STUDIO_IMAGE=viper-studio:1`. Without it both
   tools report that the sandbox is missing. Rebuild it now and then for security updates:

   ```sh
   docker build --pull -t viper-studio:1 apps/core/sandbox/studio
   ```

5. Create a new bot with @BotFather and turn group privacy off, so that members do not have to mention the bot.
6. Create the account. The token is read from the environment, never from an argument:

   ```sh
   VIPER_ANALYST_BOT_TOKEN=... npm run account -- analyst create <your telegram user id> <name>
   ```

7. Restart core, add the bot to the group and send `/aktifkan`. Only the user id from step 6 can activate a group or use the
   bot in a private chat.

`npm run account -- analyst list` shows the accounts. `analyst disable <id>` removes the bot and disables the account; restart
core afterwards.
