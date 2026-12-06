import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { STRIPE_SECRET, json, stripeHeader } from "./helpers/sign.js";

describe("T-10 panne d'écriture (RM-04)", () => {
  it("CA-12 : base indisponible : 500, aucune livraison tentée", async () => {
    const failing: Db = { query: vi.fn(), tx: vi.fn().mockRejectedValue(new Error("base indisponible")), close: async () => {} };
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const config = loadConfig({ ADMIN_TOKEN: "a", STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, DESTINATIONS: JSON.stringify([{ name: "crm", url: "https://crm.test", secret: "s" }]) }, () => {});
    const now = 1_765_000_000_000;
    const app = buildApp({ config, db: failing, now: () => now });
    const body = json({ id: "evt_1" });
    const res = await app.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeHeader(body, Math.floor(now / 1000)) } });
    expect(res.statusCode).toBe(500);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
