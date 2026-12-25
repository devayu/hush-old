/** Secret key names: uppercase only, so `foo` and `FOO` can never collide. */
export const SECRET_KEY_RE = /^[A-Z_][A-Z0-9_]{0,255}$/;

/** Slugs for orgs, projects and environments. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Keys with this prefix are reserved for hush itself. */
export const RESERVED_KEY_PREFIX = "HUSH_";

/** Where the hush command talks to unless told otherwise. */
export const DEFAULT_API_URL = "https://hush-api.offspace.studio";
/** Where hosted hush and its install script live. */
export const SITE_URL = "https://hush.offspace.studio";

/** First path segments the dashboard uses itself. An org with one of these slugs could not be opened. */
export const RESERVED_ORG_SLUGS = [
  "agents",
  "api",
  "cli",
  "connect",
  "email",
  "fonts",
  "install",
  "login",
  "open",
  "privacy",
  "security",
  "send",
  "terms",
  "vercel",
];

/** Pages next to the projects of an org. A project with one of these slugs could not be opened. */
export const RESERVED_PROJECT_SLUGS = ["audit", "shared", "tokens", "vercel"];

/**
 * The hidden project that holds an org's shared keys. No project can be called this, because it isn't a valid slug,
 * so every look-up by a name that someone typed leaves it out.
 */
export const SHARED_PROJECT = "@shared";

export const LIMITS = {
  valueMaxBytes: 65_536,
  projectsPerOrg: 100,
  environmentsPerProject: 20,
  secretsPerEnvironment: 1000,
  /** Not counting revoked ones. */
  tokensPerOrg: 100,
  /** Encrypted values, old versions included. */
  storedBytesPerOrg: 10_485_760,
  batchMaxKeys: 500,
  bodyMaxBytes: 1_048_576,
  /** The same megabyte inside a sealed box, which travels as base64. */
  sealedBodyMaxBytes: 1_410_000,
  /** Names in one link that asks someone for keys. */
  keysPerRequest: 20,
  /** Links that still work, per person. */
  openKeyRequests: 10,
  keyRequestsPerDay: 20,
  /** How long the dashboard may open secrets after the user confirmed it is them. */
  revealMinutes: 30,
} as const;

export function isValidSecretKey(key: string): boolean {
  return SECRET_KEY_RE.test(key) && !key.startsWith(RESERVED_KEY_PREFIX);
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function isValidSecretValue(value: string): boolean {
  return new TextEncoder().encode(value).byteLength <= LIMITS.valueMaxBytes;
}
