import { describe, expect, it, vi } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("T-02 configuration", () => {
  it("CA-39 : sans jeton d'administration, le démarrage échoue avec une erreur explicite", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ ADMIN_TOKEN: "  " })).toThrow(/ADMIN_TOKEN/);
  });

  it("RM-07 : une destination sans secret déclenche un avertissement, sans jamais écrire de secret", () => {
    const warn = vi.fn();
    const c = loadConfig({ ADMIN_TOKEN: "t", DESTINATIONS: JSON.stringify([{ name: "crm", url: "https://crm.test/hook", secret: "s3cr3t" }, { name: "compta", url: "https://compta.test/hook" }]) }, warn);
    expect(c.destinations).toEqual([{ name: "crm", url: "https://crm.test/hook", secret: "s3cr3t" }, { name: "compta", url: "https://compta.test/hook", secret: null }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("compta");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("s3cr3t");
  });

  it("refuse une destination mal décrite ou déclarée deux fois", () => {
    expect(() => loadConfig({ ADMIN_TOKEN: "t", DESTINATIONS: "pas du json" })).toThrow(ConfigError);
    expect(() => loadConfig({ ADMIN_TOKEN: "t", DESTINATIONS: JSON.stringify([{ name: "a" }]) })).toThrow(/url/);
    expect(() => loadConfig({ ADMIN_TOKEN: "t", DESTINATIONS: JSON.stringify([{ name: "a", url: "https://x" }, { name: "a", url: "https://y" }]) })).toThrow(/deux fois/);
  });
});
