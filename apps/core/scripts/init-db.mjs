import { Client } from "pg";

const client = new Client({
  host: process.env.VIPER_DB_HOST || "127.0.0.1",
  port: Number(process.env.VIPER_DB_PORT) || 5432,
  user: process.env.VIPER_DB_USER || "postgres",
  password: process.env.VIPER_DB_PASSWORD || "af097d13ea32a9f5839010d94fa1738a37fd2d49bf00f64b4e161bce4bf9b9a4",
  database: "postgres",
});

async function main() {
  await client.connect();
  const dbName = process.env.VIPER_DB_NAME || "viper_pro";
  const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (res.rowCount === 0) {
    console.log(`Database '${dbName}' does not exist. Creating...`);
    await client.query(`CREATE DATABASE ${dbName}`);
    console.log(`Database '${dbName}' created successfully.`);
  } else {
    console.log(`Database '${dbName}' already exists.`);
  }
  await client.end();
}

main().catch((err) => {
  console.error("Failed to init database:", err.message);
  process.exit(1);
});
