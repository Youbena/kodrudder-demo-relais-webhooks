import { describe, expect, it } from "vitest";
import { verifyGithub } from "../src/signature/github.js";
import { GITHUB_SECRET, githubHeader } from "./helpers/sign.js";

const body = Buffer.from('{"action":"opened","number":42}');

describe("T-07 signature GitHub (RM-02)", () => {
  it("signature correcte : acceptée", () => {
    expect(verifyGithub(githubHeader(body), body, GITHUB_SECRET)).toEqual({ ok: true });
  });
  it("CA-05 : sans X-Hub-Signature-256 : refusée", () => {
    expect(verifyGithub(undefined, body, GITHUB_SECRET)).toEqual({ ok: false, reason: "missing_header" });
  });
  it("CA-06 : corps signé puis envoyé avec des espaces différents : refusée", () => {
    const sent = Buffer.from('{ "action": "opened", "number": 42 }');
    expect(verifyGithub(githubHeader(body), sent, GITHUB_SECRET)).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("signature fausse ou sans préfixe sha256= : refusée", () => {
    expect(verifyGithub(githubHeader(body, "autre"), body, GITHUB_SECRET)).toMatchObject({ ok: false });
    expect(verifyGithub(githubHeader(body).slice(7), body, GITHUB_SECRET)).toMatchObject({ ok: false });
  });
});
