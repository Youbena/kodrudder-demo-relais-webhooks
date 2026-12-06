// T-04 : applique les fichiers migrations/NNN_*.sql une seule fois, dans l'ordre, une transaction par fichier.
// Journal dans `schema_migrations` : relancer n'applique rien de nouveau.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./db.js";

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map(r => r.name));
  const files = (await readdir(dir)).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await db.tx(async q => {
      await q.query(sql);
      await q.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}

// `npm run migrate`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { pgDb } = await import("./db.js");
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL est absent."); process.exit(1); }
  const db = pgDb(url);
  const applied = await migrate(db);
  console.log(applied.length ? `Migrations appliquées : ${applied.join(", ")}` : "Aucune migration à appliquer.");
  await db.close();
}
