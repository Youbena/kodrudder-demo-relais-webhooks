import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { testDb } from "./helpers/db.js";
import { GITHUB_SECRET, STRIPE_SECRET, githubHeader, json, stripeHeader } from "./helpers/sign.js";

const NOW = 1_765_000_000_000;
const config = loadConfig({ ADMIN_TOKEN: "admin-token", STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, GITHUB_WEBHOOK_SECRET: GITHUB_SECRET, DESTINATIONS: JSON.stringify([{ name: "crm", url: "https://crm.test/hook", secret: "d" }]) }, () => {});
let db: Awaited<ReturnType<typeof testDb>>;
afterEach(async () => { await db?.close(); });
const setup = async () => { db = await testDb(); return buildApp({ config, db, now: () => NOW }); };
const t = Math.floor(NOW / 1000);
const events = async () => Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM events")).rows[0]!.n);
const stripe = (app: Awaited<ReturnType<typeof setup>>, body: Buffer, headers: Record<string, string>) => app.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", ...headers } });
const github = (app: Awaited<ReturnType<typeof setup>>, body: Buffer, headers: Record<string, string>) => app.inject({ method: "POST", url: "/webhooks/github", payload: body, headers: { "content-type": "application/json", ...headers } });

describe("T-09 routes de webhooks, une ligne de la table de décision par test", () => {
  it("CA-01 : Stripe valide : 200 et événement en base, sans en-tête de signature stocké (RM-12)", async () => {
    const app = await setup(); const body = json({ id: "evt_1" });
    const res = await stripe(app, body, { "stripe-signature": stripeHeader(body, t - 10) });
    expect(res.statusCode).toBe(200);
    const { rows } = await db.query<{ external_id: string; headers: Record<string, string> }>("SELECT external_id, headers FROM events");
    expect(rows[0]!.external_id).toBe("evt_1");
    expect(JSON.stringify(rows[0]!.headers)).not.toMatch(/signature/i);
  });

  it("ligne 1, CA-02 : signature Stripe invalide : 400, rien d'écrit", async () => {
    const app = await setup(); const body = json({ id: "evt_1" });
    expect((await stripe(app, body, { "stripe-signature": stripeHeader(body, t, "autre") })).statusCode).toBe(400);
    expect(await events()).toBe(0);
  });

  it("ligne 2, CA-03 : horodatage Stripe trop vieux : 400", async () => {
    const app = await setup(); const body = json({ id: "evt_1" });
    expect((await stripe(app, body, { "stripe-signature": stripeHeader(body, t - 301) })).statusCode).toBe(400);
    expect(await events()).toBe(0);
  });

  it("ligne 3 (EC-04) : corps Stripe non JSON ou sans id : 400", async () => {
    const app = await setup();
    const raw = Buffer.from("pas du json");
    expect((await stripe(app, raw, { "stripe-signature": stripeHeader(raw, t) })).statusCode).toBe(400);
    const noId = json({ type: "invoice.paid" });
    expect((await stripe(app, noId, { "stripe-signature": stripeHeader(noId, t) })).statusCode).toBe(400);
  });

  it("CA-05 : GitHub sans signature : 401", async () => {
    const app = await setup(); const body = json({ action: "opened" });
    expect((await github(app, body, { "x-github-delivery": "d-1" })).statusCode).toBe(401);
    expect(await events()).toBe(0);
  });

  it("un ping GitHub sans signature est accepté (configuration du webhook)", async () => {
    const app = await setup(); const body = json({ zen: "Keep it logically awesome." });
    expect((await github(app, body, { "x-github-event": "ping", "x-github-delivery": "ping-1" })).statusCode).toBe(200);
  });

  it("CA-07 : GitHub valide : 200, événement identifié par X-GitHub-Delivery", async () => {
    const app = await setup(); const body = json({ action: "opened" });
    const res = await github(app, body, { "x-hub-signature-256": githubHeader(body), "x-github-delivery": "d-42" });
    expect(res.statusCode).toBe(200);
    expect((await db.query<{ external_id: string }>("SELECT external_id FROM events")).rows[0]!.external_id).toBe("d-42");
  });

  it("CA-08 : GitHub valide sans identifiant : 400, rien d'écrit", async () => {
    const app = await setup(); const body = json({ action: "opened" });
    expect((await github(app, body, { "x-hub-signature-256": githubHeader(body) })).statusCode).toBe(400);
    expect(await events()).toBe(0);
  });

  it("ligne 4, CA-09 : doublon : 200, une seule ligne, aucune livraison de plus", async () => {
    const app = await setup(); const body = json({ id: "evt_1" }); const h = { "stripe-signature": stripeHeader(body, t) };
    await stripe(app, body, h);
    expect((await stripe(app, body, h)).statusCode).toBe(200);
    expect(await events()).toBe(1);
    expect(Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM deliveries")).rows[0]!.n)).toBe(1);
  });

  it("CA-10 (EC-05) : doublon à signature invalide : rejeté, la signature passe avant la déduplication", async () => {
    const app = await setup(); const body = json({ action: "opened" });
    await github(app, body, { "x-hub-signature-256": githubHeader(body), "x-github-delivery": "d-1" });
    expect((await github(app, body, { "x-hub-signature-256": githubHeader(body, "faux"), "x-github-delivery": "d-1" })).statusCode).toBe(401);
  });

  it("CA-11 : deux requêtes identiques en parallèle : deux 200, une seule ligne", async () => {
    const app = await setup(); const body = json({ id: "evt_1" }); const h = { "stripe-signature": stripeHeader(body, t) };
    const [a, b] = await Promise.all([stripe(app, body, h), stripe(app, body, h)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(await events()).toBe(1);
  });

  it("CA-14 (EC-03) : corps de 2 Mo : 413 avant tout calcul de signature", async () => {
    const app = await setup(); const big = Buffer.alloc(2 * 1024 * 1024, 120);
    expect((await stripe(app, big, { "stripe-signature": "t=1,v1=00" })).statusCode).toBe(413);
  });

  it("CA-38 : le jeton d'administration n'ouvre pas les routes de webhooks", async () => {
    const app = await setup(); const body = json({ id: "evt_1" });
    expect((await stripe(app, body, { authorization: "Bearer admin-token" })).statusCode).toBe(400);
  });
});
