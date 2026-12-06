import { afterEach, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate.js";
import { testDb } from "./helpers/db.js";

let db: Awaited<ReturnType<typeof testDb>>;
afterEach(async () => { await db?.close(); });

describe("T-03, T-04 migrations", () => {
  it("relancer n'applique rien de nouveau (journal schema_migrations)", async () => {
    db = await testDb();
    expect(await migrate(db)).toEqual([]);
    const { rows } = await db.query<{ name: string }>("SELECT name FROM schema_migrations");
    expect(rows.map(r => r.name)).toEqual(["001_init.sql"]);
  });

  it("les contraintes du dossier refusent un statut interdit, une 7e tentative, un PENDING sans échéance", async () => {
    db = await testDb();
    await expect(db.query("INSERT INTO events (provider, external_id, body, status) VALUES ('stripe', 'evt_1', '\\x00', 'DONE')")).rejects.toThrow();
    const ev = await db.query<{ id: string }>("INSERT INTO events (provider, external_id, body) VALUES ('stripe', 'evt_2', '\\x00') RETURNING id");
    const id = ev.rows[0]!.id;
    await expect(db.query("INSERT INTO deliveries (event_id, destination, attempt_count, next_attempt_at) VALUES ($1, 'a', 7, now())", [id])).rejects.toThrow();
    await expect(db.query("INSERT INTO deliveries (event_id, destination) VALUES ($1, 'b')", [id])).rejects.toThrow();
    await expect(db.query("INSERT INTO deliveries (event_id, destination, status, attempt_count) VALUES ($1, 'c', 'FAILED', 3)", [id])).rejects.toThrow();
    await expect(db.query("INSERT INTO events (provider, external_id, body) VALUES ('gitlab', 'x', '\\x00')")).rejects.toThrow();
  });
});
