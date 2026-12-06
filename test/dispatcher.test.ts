import { afterEach, describe, expect, it, vi } from "vitest";
import { runDue } from "../src/dispatcher.js";
import { testDb } from "./helpers/db.js";
import { clock, deliveries, dest, fakeDestination, received, type TestDb } from "./helpers/dispatch.js";

let db: TestDb;
afterEach(async () => { vi.useRealTimers(); await db?.close(); });

describe("T-13 dispatcher (RM-06, RM-07, EC-07)", () => {
  it("CA-18 : 500 puis 200 : deuxième tentative après environ 10 s, livraison DELIVERED", async () => {
    db = await testDb(); await received(db, ["crm"]);
    const c = clock(); const d = fakeDestination([500, 200]); const deps = { db, destinations: [dest("crm")], fetch: d.fetch, now: c.now, random: () => 0.5 };
    expect(await runDue(deps)).toBe(1);
    expect(await deliveries(db)).toMatchObject([{ status: "PENDING", attempt_count: 1, last_status_code: 500 }]);
    c.advance(9_000); expect(await runDue(deps)).toBe(0); // pas encore due
    c.advance(1_500); expect(await runDue(deps)).toBe(1);
    expect(await deliveries(db)).toMatchObject([{ status: "DELIVERED", attempt_count: 2, last_status_code: 200 }]);
  });

  it("CA-20 : une réponse 404 compte comme un échec et sera retentée", async () => {
    db = await testDb(); await received(db, ["crm"]);
    const d = fakeDestination([404]);
    await runDue({ db, destinations: [dest("crm")], fetch: d.fetch, now: clock().now });
    expect(await deliveries(db)).toMatchObject([{ status: "PENDING", attempt_count: 1, last_status_code: 404 }]);
  });

  it("CA-21 : une destination muette est interrompue à 10 s et la tentative est comptée", async () => {
    db = await testDb(); await received(db, ["crm"]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const silent = ((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    const run = runDue({ db, destinations: [dest("crm")], fetch: silent, now: clock().now });
    await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(10_000); expect(await deliveries(db)).toMatchObject([{ attempt_count: 1 }]); });
    await run;
    const [row] = await deliveries(db);
    expect(row).toMatchObject({ status: "PENDING", attempt_count: 1 });
    expect((await db.query<{ last_error: string }>("SELECT last_error FROM deliveries")).rows[0]!.last_error).toContain("10 s");
  });

  it("CA-22 : la requête sortante porte X-Relay-Timestamp et X-Relay-Signature, jamais les en-têtes du fournisseur", async () => {
    db = await testDb(); await received(db, ["crm"]);
    const d = fakeDestination([200]);
    await runDue({ db, destinations: [dest("crm", "secret-crm")], fetch: d.fetch, now: clock().now });
    expect(Object.keys(d.calls[0]!.headers)).toEqual(expect.arrayContaining(["X-Relay-Timestamp", "X-Relay-Signature"]));
    expect(JSON.stringify(d.calls[0]!.headers)).not.toMatch(/stripe-signature|x-hub-signature/i);
    expect(d.calls[0]!.body).toBe('{"id":"evt_1"}'); // corps d'origine, octet pour octet
  });
});
