// T-02 : configuration lue au démarrage (D-02). Fournisseurs et secrets, destinations, jeton d'administration.
// RM-10 : sans jeton d'administration, le processus refuse de démarrer (CA-39).
// RM-07 : une destination sans secret est acceptée, avec un avertissement. Aucune valeur de secret n'est journalisée.

export interface Destination { name: string; url: string; secret: string | null }
export interface Config {
  adminToken: string;
  stripeSecret: string | null;
  githubSecret: string | null;
  destinations: Destination[];
  /** RM-04 : limite du corps reçu, 1 Mo (H). */
  bodyLimit: number;
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env, warn: (msg: string) => void = console.warn): Config {
  const adminToken = env.ADMIN_TOKEN?.trim();
  if (!adminToken) throw new ConfigError("ADMIN_TOKEN est absent : le relais refuse de démarrer sans jeton d'administration (RM-10).");

  let raw: unknown = [];
  if (env.DESTINATIONS?.trim()) {
    try { raw = JSON.parse(env.DESTINATIONS); }
    catch { throw new ConfigError("DESTINATIONS doit être un tableau JSON : [{\"name\":\"crm\",\"url\":\"https://…\",\"secret\":\"…\"}]."); }
  }
  if (!Array.isArray(raw)) throw new ConfigError("DESTINATIONS doit être un tableau JSON.");
  const names = new Set<string>();
  const destinations = raw.map((d, i): Destination => {
    const o = (d ?? {}) as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const url = typeof o.url === "string" ? o.url.trim() : "";
    if (!name || !/^https?:\/\//.test(url)) throw new ConfigError(`Destination n° ${i + 1} : « name » et « url » (http ou https) sont obligatoires.`);
    if (names.has(name)) throw new ConfigError(`Destination « ${name} » déclarée deux fois.`);
    names.add(name);
    const secret = typeof o.secret === "string" && o.secret.length > 0 ? o.secret : null;
    if (!secret) warn(`Destination « ${name} » sans secret : ses tentatives partiront sans en-tête X-Relay-Signature (RM-07).`);
    return { name, url, secret };
  });

  return {
    adminToken,
    stripeSecret: env.STRIPE_WEBHOOK_SECRET || null,
    githubSecret: env.GITHUB_WEBHOOK_SECRET || null,
    destinations,
    bodyLimit: Number(env.BODY_LIMIT_BYTES) > 0 ? Number(env.BODY_LIMIT_BYTES) : 1024 * 1024,
  };
}
