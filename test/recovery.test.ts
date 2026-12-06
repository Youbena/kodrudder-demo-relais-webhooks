import { afterEach, describe, expect, it } from "vitest";
import { startDispatcher } from "../src/dispatcher.js";
import { testDb } from "./helpers/db.js";
import { deliveries, dest, fakeDestination, received, type TestDb } from "./helpers/dispatch.js";

let db: TestDb;
afterEach(async () => { await db?.close(); });

describe("T-15 reprise au démarrage (RM-08)", () => {
  it("CA-24 : des livraisons PENDING échues sont retentées par une nouvelle instance, sans nouvel appel du fournisseur", async () => {
    db = await testDb(); await received(db, ["crm", "compta"]);
    await db.query("UPDATE deliveries SET attempt_count = 2, next_attempt_at = now() - interval '5 minutes'");
    const d = fakeDestination([200]);
    const loop = startDispatcher({ db, destinations: [dest("crm"), dest("compta")], fetch: d.fetch, intervalMs: 10 });
    await new Promise(r => setTimeout(r, 300));
    await loop.stop(); // toujours arrêter la boucle en fin de test
    expect(d.calls).toHaveLength(2);
    expect(await deliveries(db)).toMatchObject([{ status: "DELIVERED", attempt_count: 3 }, { status: "DELIVERED", attempt_count: 3 }]);
  });

  it("une 6e tentative interrompue reste comptée : la livraison passe à FAILED au démarrage, sans 7e", async () => {
    db = await testDb(); await received(db, ["crm"]);
    await db.query("UPDATE deliveries SET attempt_count = 6, next_attempt_at = now() - interval '1 minute'");
    const d = fakeDestination([200]);
    const loop = startDispatcher({ db, destinations: [dest("crm")], fetch: d.fetch, intervalMs: 10 });
    await new Promise(r => setTimeout(r, 200));
    await loop.stop();
    expect(d.calls).toHaveLength(0);
    expect(await deliveries(db)).toMatchObject([{ status: "FAILED", attempt_count: 6 }]);
  });
});
