import pg from "pg";

// Parse skill parameters
let params = {};
try {
  if (process.env.VIPER_SKILL_PARAMS) {
    params = JSON.parse(process.env.VIPER_SKILL_PARAMS);
  } else {
    for (const arg of process.argv.slice(2)) {
      if (arg.startsWith("--json-params=")) {
        params = JSON.parse(arg.slice(14));
      }
    }
  }
} catch {
  // Use defaults
}

const targetDb = params.database || process.env.VIPER_DB_NAME || "viper_pro";
const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : 15;

const client = new pg.Client({
  host: process.env.VIPER_DB_HOST || "127.0.0.1",
  port: parseInt(process.env.VIPER_DB_PORT || "5432", 10),
  database: targetDb,
  user: process.env.VIPER_DB_USER || "postgres",
  password: process.env.VIPER_DB_PASSWORD,
  connectionTimeoutMillis: 5000,
  statement_timeout: 5000,
  application_name: "viper-pro-postgres-doctor",
});

async function run() {
  await client.connect();
  try {
  await client.query('BEGIN READ ONLY');

  // 1. Database sizes
  const dbRes = await client.query(`
    SELECT datname, pg_size_pretty(pg_database_size(datname)) AS size,
           pg_database_size(datname) AS bytes
    FROM pg_database
    ORDER BY pg_database_size(datname) DESC
    LIMIT 10;
  `);

  // 2. Connections
  const connRes = await client.query(`
    SELECT coalesce(state, 'total') AS state, count(*) AS count
    FROM pg_stat_activity
    GROUP BY GROUPING SETS ((state), ())
    ORDER BY count DESC;
  `);

  // 3. User table statistics & bloat (using relname!)
  const tableRes = await client.query(`
    SELECT schemaname,
           relname AS tablename,
           pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
           n_live_tup AS live_tuples,
           n_dead_tup AS dead_tuples,
           last_vacuum,
           last_autovacuum
    FROM pg_stat_user_tables
    ORDER BY pg_total_relation_size(relid) DESC
    LIMIT $1;
  `, [limit]);

  // 4. Cache hit ratio
  const cacheRes = await client.query(`
    SELECT
      sum(heap_blks_read) AS blks_read,
      sum(heap_blks_hit)  AS blks_hit,
      CASE
        WHEN (sum(heap_blks_hit) + sum(heap_blks_read)) = 0 THEN 100.0
        ELSE round((sum(heap_blks_hit)::numeric / (sum(heap_blks_hit) + sum(heap_blks_read))::numeric) * 100, 2)
      END AS cache_hit_percentage
    FROM pg_statio_user_tables;
  `);

  const report = {
    targetDatabase: targetDb,
    checkedAt: new Date().toISOString(),
    databases: dbRes.rows,
    connections: connRes.rows,
    tables: tableRes.rows,
    cacheHitRatio: cacheRes.rows[0]?.cache_hit_percentage ?? "N/A",
    status: "collected",
    partial: true,
    limits: { databases: 10, tables: limit },
    warning: "Bounded diagnostic snapshot. Dead tuple counts are estimates, not measured bloat. No repair or health conclusion is implied.",
  };

  console.log(JSON.stringify(report, null, 2));
  } finally { await client.end(); }
}

run().catch((err) => {
  console.error(JSON.stringify({ error: err.message, status: "error" }));
  process.exit(1);
});
