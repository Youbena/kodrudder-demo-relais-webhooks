// T-05 : helpers de signature. Le calcul porte toujours sur les octets envoyés, jamais sur un objet re-sérialisé.
import { githubSignature } from "../../src/signature/github.js";
import { stripeSignature } from "../../src/signature/stripe.js";

export const STRIPE_SECRET = "whsec_test_stripe";
export const GITHUB_SECRET = "gh_test_secret";

export function stripeHeader(body: Buffer, t: number, secret = STRIPE_SECRET): string {
  return `t=${t},v1=${stripeSignature(secret, t, body)}`;
}
export function githubHeader(body: Buffer, secret = GITHUB_SECRET): string {
  return githubSignature(secret, body);
}
export const json = (v: unknown) => Buffer.from(JSON.stringify(v));
