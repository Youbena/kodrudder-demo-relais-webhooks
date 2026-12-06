// Démarrage : configuration, migrations, puis écoute (T-23 complétera avec le dispatcher et la purge).
import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { pgDb } from "./db.js";
import { migrate } from "./migrate.js";

try {
  const config = loadConfig();
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigError("DATABASE_URL est absent.");
  const db = pgDb(url);
  await migrate(db);
  const app = buildApp({ config, db });
  await app.listen({ port: Number(process.env.PORT) || 8080, host: "0.0.0.0" });
  const stop = async () => { await app.close(); await db.close(); process.exit(0); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
