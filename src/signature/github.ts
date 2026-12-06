// T-07 / RM-02 : signature GitHub. `X-Hub-Signature-256: sha256=<hex>`, HMAC-SHA256 des octets reçus,
// jamais d'un JSON re-sérialisé (CA-06). En-tête absent ou signature fausse : 401.
import { createHmac } from "node:crypto";
import { safeEqualHex } from "./stripe.js";

export type GithubCheck = { ok: true } | { ok: false; reason: "missing_header" | "bad_signature" | "no_secret" };

export function githubSignature(secret: string, body: Buffer): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function verifyGithub(header: string | undefined, body: Buffer, secret: string | null): GithubCheck {
  if (!secret) return { ok: false, reason: "no_secret" };
  if (!header) return { ok: false, reason: "missing_header" };
  if (!header.startsWith("sha256=")) return { ok: false, reason: "bad_signature" };
  return safeEqualHex(header.toLowerCase(), githubSignature(secret, body)) ? { ok: true } : { ok: false, reason: "bad_signature" };
}
