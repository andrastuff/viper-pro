import { Client } from "pg";

const client = new Client({
  host: process.env.VIPER_DB_HOST || "127.0.0.1",
  port: Number(process.env.VIPER_DB_PORT) || 5432,
  user: process.env.VIPER_DB_USER || "postgres",
  password: process.env.VIPER_DB_PASSWORD || "af097d13ea32a9f5839010d94fa1738a37fd2d49bf00f64b4e161bce4bf9b9a4",
  database: process.env.VIPER_DB_NAME || "viper_pro",
});

async function main() {
  await client.connect();
  const res = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name", ["viper_engine"]);
  console.log(`Found ${res.rowCount} tables in viper_pro (schema 'viper_engine'):`);
  for (const row of res.rows) {
    console.log(` - ${row.table_name}`);
  }
  await client.end();
}

main().catch(err => {
  console.error("Verification failed:", err.message);
  process.exit(1);
});
