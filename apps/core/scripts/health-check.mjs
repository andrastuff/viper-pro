import { parseAppConfig } from "../dist/config/env.js";
import { detectOs } from "../dist/tools/os/index.js";

console.log("Checking Viper Pro configuration and OS capability...");
try {
  const config = parseAppConfig(process.env);
  console.log("-> App ID:", config.appId);
  console.log("-> Listen:", `${config.listen.host}:${config.listen.port}`);
  const database = config.database;
  console.log("-> Database Target:", database.driver === "sqlite" ? database.directory :
    `${database.config.user}@${database.config.host}:${database.config.port}/${database.config.database}`);
  console.log("-> Model Provider:", config.model.provider, `(${config.model.model})`);

  const osInfo = await detectOs();
  console.log("-> Local Environment:", osInfo.platform, osInfo.release, `(Win11: ${osInfo.isWindows11})`);
  console.log("\nViper Pro Health Check OK!");
} catch (error) {
  console.error("Health check error:", error);
  process.exitCode = 1;
}
