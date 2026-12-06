import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signOutgoing } from "../src/dispatcher.js";

const body = Buffer.from('{"id":"evt_1"}');

describe("T-12 signature sortante (RM-07, EC-06)", () => {
  it("CA-22 : X-Relay-Signature = HMAC-SHA256(secret, timestamp + \".\" + corps) en hexadécimal", () => {
    const h = signOutgoing("dest-secret", body, 1_765_000_000_000);
    expect(h["X-Relay-Timestamp"]).toBe("1765000000");
    expect(h["X-Relay-Signature"]).toBe(createHmac("sha256", "dest-secret").update(`1765000000.${body.toString()}`).digest("hex"));
  });
  it("CA-23 : deux tentatives, deux horodatages distincts", () => {
    expect(signOutgoing("s", body, 1_765_000_000_000)["X-Relay-Timestamp"]).not.toBe(signOutgoing("s", body, 1_765_000_060_000)["X-Relay-Timestamp"]);
  });
  it("destination sans secret : aucun en-tête de signature", () => {
    expect(signOutgoing(null, body, Date.now())).toEqual({});
  });
});
