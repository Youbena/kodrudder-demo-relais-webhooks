import { describe, expect, it } from "vitest";
import { nextDelay } from "../src/dispatcher.js";

describe("T-11 délai entre tentatives (RM-06)", () => {
  it("CA-19 : délais nominaux 10, 20, 40, 80, 160 s", () => {
    expect([1, 2, 3, 4, 5].map(a => nextDelay(a, () => 0.5))).toEqual([10_000, 20_000, 40_000, 80_000, 160_000]);
  });
  it("CA-18 : jitter ±20 % appliqué au délai nominal, jamais cumulé", () => {
    expect(nextDelay(1, () => 0)).toBe(8_000);
    expect(nextDelay(1, () => 0.999999)).toBe(12_000);
    expect(nextDelay(5, () => 0)).toBe(128_000);
  });
});
