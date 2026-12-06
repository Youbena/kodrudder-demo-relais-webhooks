import { afterEach, describe, expect, it } from "vitest";
import { ingest } from "../src/ingest.js";
import { testDb } from "./helpers/db.js";

let db: Awaited<ReturnType<typeof testDb>>;
afterEach(async () => { await db?.close(); });
const evt = (id: string) => ({ provider: "stripe" as const, externalId: id, headers: {}, body: Buffer.from(`{"id":"${id}"}`) });
const count = async (table: string) => Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]!.n);

describe("T-08 ingestion transactionnelle (RM-03, RM-04, RM-05)", () => {
  it("CA-15 : deux destinations : deux livraisons PENDING, avec échéance", async () => {
    db = await testDb();
    expect(await ingest(db, evt("evt_1"), ["crm", "compta"])).toMatchObject({ duplicate: false, deliveries: 2 });
    const { rows } = await db.query<{ destination: string; status: string; due: boolean }>("SELECT destination, status, next_attempt_at IS NOT NULL AS due FROM deliveries ORDER BY destination");
    expect(rows).toEqual([{ destination: "compta", status: "PENDING", due: true }, { destination: "crm", status: "PENDING", due: true }]);
  });

  it("CA-09 : un doublon ne crée ni événement ni livraison", async () => {
    db = await testDb();
    await ingest(db, evt("evt_1"), ["crm"]);
    expect(await ingest(db, evt("evt_1"), ["crm"])).toEqual({ duplicate: true });
    expect(await count("events")).toBe(1);
    expect(await count("deliveries")).toBe(1);
  });

  it("CA-11 : deux réceptions simultanées du même événement : une seule ligne", async () => {
    db = await testDb();
    const [a, b] = await Promise.all([ingest(db, evt("evt_1"), ["crm"]), ingest(db, evt("evt_1"), ["crm"])]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect(await count("events")).toBe(1);
  });

  it("CA-17 : sans destination, l'événement est enregistré sans livraison", async () => {
    db = await testDb();
    await ingest(db, evt("evt_1"), []);
    expect(await count("events")).toBe(1);
    expect(await count("deliveries")).toBe(0);
  });
});
