// Read-only audit: how much chat history Viper carries into each LLM request.
// Replicates viper-engine historyStart() (adapters/persistence/postgres/checkpoint-reader.js):
// cutoff = position of the LIMIT-th most recent user message at/before the run's anchor;
// if fewer than LIMIT user messages exist, history starts at position 1 (whole conversation).
// LIMIT = config.maxChatBubbles = VIPER_MAX_CHAT_BUBBLES (default 25).
// Run from apps/core so that "pg" resolves: node scripts/history-window-audit.mjs [days]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const env = Object.fromEntries(
  readFileSync(root + ".env", "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const LIMIT = Number(env.VIPER_MAX_CHAT_BUBBLES || 25);
const DAYS = Number(process.argv[2] || 2);

const pool = new pg.Pool({
  host: env.VIPER_DB_HOST,
  port: Number(env.VIPER_DB_PORT || 5432),
  database: env.VIPER_DB_NAME,
  user: env.VIPER_DB_USER,
  password: env.VIPER_DB_PASSWORD,
  max: 1,
});
const q = async (sql, params) => (await pool.query(sql, params)).rows;

const SQL = `
WITH runs AS (
  SELECT r.id, r.conversation_id
  FROM viper_engine.runs r
  WHERE r.created_at > now() - ($1::int * interval '1 day')
),
anchored AS (
  SELECT runs.id, runs.conversation_id,
    (SELECT min(m.position) FROM viper_engine.messages m
      WHERE m.conversation_id = runs.conversation_id AND m.run_id = runs.id) AS anchor
  FROM runs
),
cut AS (
  SELECT anchored.id, anchored.conversation_id,
    CASE
      WHEN anchored.anchor IS NULL THEN 1
      WHEN (SELECT count(*) FROM viper_engine.messages u
             WHERE u.conversation_id = anchored.conversation_id
               AND u.role = 'user' AND u.position <= anchored.anchor) < $2 THEN 1
      ELSE coalesce((SELECT nth.position FROM (
              SELECT um.position FROM viper_engine.messages um
              WHERE um.conversation_id = anchored.conversation_id
                AND um.role = 'user' AND um.position <= anchored.anchor
              ORDER BY um.position DESC OFFSET $2::int - 1 LIMIT 1) nth), 1)
    END AS cutoff
  FROM anchored
),
windowed AS (
  SELECT cut.id, cut.cutoff,
    count(m.id) AS msgs,
    sum(length(m.content::text) + coalesce(length(m.tool_calls::text), 0)) AS chars,
    count(m.id) FILTER (WHERE m.run_id = cut.id) AS own_run_msgs,
    count(m.id) FILTER (WHERE m.role = 'user') AS user_msgs,
    count(m.id) FILTER (WHERE m.role = 'tool') AS tool_msgs,
    count(m.id) FILTER (WHERE m.role = 'assistant') AS asst_msgs
  FROM cut
  LEFT JOIN viper_engine.messages m
    ON m.conversation_id = cut.conversation_id AND m.position >= cut.cutoff
  GROUP BY cut.id, cut.cutoff
)
SELECT count(*) AS runs,
  round(avg(user_msgs), 1) AS avg_user_turns_in_window,
  round(avg(msgs), 1) AS avg_msgs,
  (percentile_cont(0.5) WITHIN GROUP (ORDER BY msgs))::int AS p50_msgs,
  (percentile_cont(0.9) WITHIN GROUP (ORDER BY msgs))::int AS p90_msgs,
  max(msgs) AS max_msgs,
  round(avg(chars))::bigint AS avg_chars,
  (percentile_cont(0.5) WITHIN GROUP (ORDER BY chars))::bigint AS p50_chars,
  max(chars) AS max_chars,
  round(avg(own_run_msgs), 1) AS avg_own_run_msgs,
  round(avg(tool_msgs), 1) AS avg_tool_msgs,
  round(avg(asst_msgs), 1) AS avg_asst_msgs,
  count(*) FILTER (WHERE cutoff = 1) AS runs_whole_conversation,
  count(*) FILTER (WHERE user_msgs >= $2) AS runs_at_limit
FROM windowed`;

const perRun = (await q(SQL, [DAYS, LIMIT]))[0];

const conv = await q(
  `SELECT count(*) AS conversations,
          (SELECT count(*) FROM viper_engine.messages) AS total_messages
   FROM viper_engine.conversations`,
);
const tok = await q(
  `SELECT round(avg(mc.input_tokens))::bigint AS avg_input_tokens,
          (percentile_cont(0.5) WITHIN GROUP (ORDER BY mc.input_tokens))::bigint AS p50_input_tokens,
          (percentile_cont(0.9) WITHIN GROUP (ORDER BY mc.input_tokens))::bigint AS p90_input_tokens,
          max(mc.input_tokens) AS max_input_tokens,
          count(*) AS model_calls,
          round(sum(coalesce(mc.cache_read_tokens, 0))::numeric / nullif(sum(mc.input_tokens), 0), 3) AS cache_hit_ratio
   FROM viper_engine.model_calls mc
   WHERE mc.started_at > now() - ($1::int * interval '1 day') AND mc.input_tokens IS NOT NULL`,
  [DAYS],
);

console.log(JSON.stringify({ window: `${DAYS}d`, limitUserTurns: LIMIT, envOverride: !!env.VIPER_MAX_CHAT_BUBBLES, perRunWindow: perRun, corpus: conv[0], providerInputTokens: tok[0] }, null, 2));
await pool.end();
