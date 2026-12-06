// T-05 : base de test. Un vrai moteur PostgreSQL embarqué (PGlite), neuf pour chaque test, migrations appliquées.
// (H) Le dossier prévoit une base PostgreSQL dans un conteneur ; PGlite donne le même SQL sans Docker.
import { PGlite } from "@electric-sql/pglite";
import type { Db, Sql } from "../../src/db.js";
import { migrate } from "../../src/migrate.js";

function wrap(pg: Pick<PGlite, "query" | "exec">): Sql {
  return {
    async query<T>(text: string, params: unknown[] = []) {
      if (!params.length && text.includes(";")) {
        const results = await pg.exec(text);
        const last = results[results.length - 1];
        return { rows: (last?.rows ?? []) as T[], rowCount: last?.affectedRows ?? 0 };
      }
      const r = await pg.query<T>(text, params as never[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
  };
}

export async function testDb(): Promise<Db & { pg: PGlite }> {
  const pg = new PGlite();
  const db: Db & { pg: PGlite } = {
    ...wrap(pg),
    pg,
    tx: fn => pg.transaction(t => fn(wrap(t as unknown as Pick<PGlite, "query" | "exec">))),
    close: () => pg.close(),
  };
  await migrate(db);
  return db;
}
