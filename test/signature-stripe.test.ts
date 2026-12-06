import { describe, expect, it } from "vitest";
import { verifyStripe } from "../src/signature/stripe.js";
import { STRIPE_SECRET, json, stripeHeader } from "./helpers/sign.js";

const body = json({ id: "evt_1", type: "invoice.paid" });
const now = 1_765_000_000;

describe("T-06 signature Stripe (RM-01)", () => {
  it("CA-01 : signature correcte, horodatage à 10 s : acceptée", () => {
    expect(verifyStripe(stripeHeader(body, now - 10), body, STRIPE_SECRET, now)).toEqual({ ok: true });
  });
  it("CA-02 : un caractère modifié dans la signature : refusée", () => {
    const h = stripeHeader(body, now); const last = h.at(-1) === "0" ? "1" : "0";
    expect(verifyStripe(h.slice(0, -1) + last, body, STRIPE_SECRET, now)).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("CA-03 : horodatage vieux de 301 s : refusé", () => {
    expect(verifyStripe(stripeHeader(body, now - 301), body, STRIPE_SECRET, now)).toEqual({ ok: false, reason: "stale_timestamp" });
  });
  it("CA-04 : deux v1, dont un valide : acceptée", () => {
    const h = `t=${now},v1=${"0".repeat(64)},${stripeHeader(body, now).split(",")[1]}`;
    expect(verifyStripe(h, body, STRIPE_SECRET, now)).toEqual({ ok: true });
  });
  it("en-tête absent ou mal formé : refusé, sans exception (longueurs différentes comprises)", () => {
    expect(verifyStripe(undefined, body, STRIPE_SECRET, now)).toMatchObject({ ok: false, reason: "missing_header" });
    expect(verifyStripe("n'importe quoi", body, STRIPE_SECRET, now)).toMatchObject({ ok: false, reason: "malformed_header" });
    expect(verifyStripe(`t=${now},v1=abc`, body, STRIPE_SECRET, now)).toMatchObject({ ok: false, reason: "bad_signature" });
  });
});
