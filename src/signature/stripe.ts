// T-06 / RM-01 : signature Stripe. En-tête `Stripe-Signature: t=<horodatage>,v1=<hex>[,v1=<hex>…]`.
// Signé : `${t}.${corps brut}` en HMAC-SHA256. Tolérance 300 s, jamais 0 (D-11). Comparaison en temps constant.
import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_TOLERANCE_S = 300;

export type StripeCheck = { ok: true } | { ok: false; reason: "missing_header" | "malformed_header" | "stale_timestamp" | "bad_signature" | "no_secret" };

export function stripeSignature(secret: string, timestamp: number, body: Buffer): string {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
}

/** Vrai si les deux chaînes hexadécimales sont égales, en temps constant (longueur testée avant, sans fuite utile). */
export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8"), y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyStripe(header: string | undefined, body: Buffer, secret: string | null, nowS = Math.floor(Date.now() / 1000), tolerance = STRIPE_TOLERANCE_S): StripeCheck {
  if (!secret) return { ok: false, reason: "no_secret" };
  if (!header) return { ok: false, reason: "missing_header" };
  let t: number | null = null; const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t" && /^\d+$/.test(v)) t = Number(v);
    else if (k === "v1" && /^[0-9a-f]+$/i.test(v)) v1.push(v.toLowerCase());
  }
  if (t === null || v1.length === 0) return { ok: false, reason: "malformed_header" };
  if (Math.abs(nowS - t) > Math.max(1, tolerance)) return { ok: false, reason: "stale_timestamp" };
  const expected = stripeSignature(secret, t, body);
  // Plusieurs v1 : une seule doit correspondre (CA-04).
  return v1.some(s => safeEqualHex(s, expected)) ? { ok: true } : { ok: false, reason: "bad_signature" };
}
