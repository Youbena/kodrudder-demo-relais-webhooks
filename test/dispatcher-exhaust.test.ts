import { afterEach, describe, expect, it } from "vitest";
import { runDue } from "../src/dispatcher.js";
import { testDb } from "./helpers/db.js";
import { clock, deliveries, dest, fakeDestination, received, type TestDb } from "./helpers/dispatch.js";

let db: TestDb;
afterEach(async () => { await db?.close(); });

describe("T-14 épuisement des tentatives (RM-05, RM-06)", () => {
  it("CA-19 : écarts 10, 20, 40, 80, 160 s puis FAILED, sans 7e tentative", async () => {
    db = await testDb(); await received(db, ["crm"]);
    const c = clock(); const d = fakeDestination([500]); const deps = { db, destinations: [dest("crm")], fetch: d.fetch, now: c.now, random: () => 0.5 };
    const at: number[] = [];
    for (let i = 0; i < 400 && d.calls.length < 7; i++) { if (await runDue(deps)) at.push(c.now()); c.advance(1_000); }
    expect(at.slice(1).map((t, i) => Math.round((t - at[i]!) / 1000))).toEqual([10, 20, 40, 80, 160]);
    expect(d.calls).toHaveLength(6);
    expect(await deliveries(db)).toMatchObject([{ status: "FAILED", attempt_count: 6 }]);
  });

  it("CA-16 : deux destinations indépendantes, l'une DELIVERED, l'autre FAILED", async () => {
    db = await testDb(); await received(db, ["compta", "crm"]);
    const c = clock(); let n = 0;
    const fetch = (async (url: string) => { n++; return new Response(null, { status: url.includes("crm") ? 200 : 500 }); }) as unknown as typeof globalThis.fetch;
    const deps = { db, destinations: [dest("crm"), dest("compta")], fetch, now: c.now, random: () => 0.5 };
    for (let i = 0; i < 400; i++) { await runDue(deps); c.advance(1_000); }
    expect(await deliveries(db)).toMatchObject([{ destination: "compta", status: "FAILED", attempt_count: 6 }, { destination: "crm", status: "DELIVERED", attempt_count: 1 }]);
    expect(n).toBe(7);
  });
});
