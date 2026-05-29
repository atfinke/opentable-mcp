/**
 * Session model + pluggable provider chain.
 *
 * The expensive-to-forge part of an OpenTable session is the Akamai-validated
 * `_abck` cookie. Per the chosen strategy, captured cookies (from Proxyman) are
 * the spine, an HTTP page scrape is the cheap auto-refresher for the per-load
 * CSRF token + APQ hashes + the short-lived `bm_*`/`ak_bmsc` cookies, and a
 * headless-browser provider can be slotted in later — all behind this interface
 * so the GraphQL client never knows which provider produced a session.
 */

export interface Session {
  /** Parsed cookie jar (name -> value). */
  cookies: Record<string, string>;
  /** Per-page-load CSRF UUID sent as the x-csrf-token header. */
  csrfToken: string | undefined;
  /** operationName -> sha256 persisted-query hash. */
  apqHashes: Record<string, string>;
  /** The JS bundle path the hashes were scraped from (deploy fingerprint). */
  bundleVersion: string | undefined;
  /** User-Agent the session was minted with — reused on every replay. */
  userAgent: string;
  /** Epoch ms when this session was acquired (for staleness heuristics). */
  acquiredAt: number;
  /** Which provider produced this session (diagnostics). */
  source: string;
}

export interface RefreshReason {
  kind:
    | "expired"
    | "akamai-blocked"
    | "persisted-query-not-found"
    | "csrf-rejected"
    | "manual";
  detail?: string;
}

export interface SessionProvider {
  /** Human-facing id for diagnostics: "captured", "http", "chained". */
  readonly name: string;
  /** Obtain a usable session (may read cache, scrape, or merge providers). */
  acquire(): Promise<Session>;
  /**
   * Best-effort refresh given why the last session failed. Returns null if this
   * provider cannot satisfy the reason, so a chain can fall through.
   */
  refresh(current: Session, reason: RefreshReason): Promise<Session | null>;
  /** Cheap predicate: is this session worth trying before we send a request? */
  isLikelyValid(session: Session): boolean;
}

/** Serialize a cookie jar into a `Cookie` header value. */
export function serializeCookies(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/** Parse a `Cookie` header value (or Set-Cookie pairs) into a jar. */
export function parseCookieHeader(header: string): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name.length > 0) jar[name] = value;
  }
  return jar;
}

/**
 * Akamai stores its sensor-validation state in the trailing segment of `_abck`.
 * A value whose 2nd `~`-delimited field is "0" (e.g. `...~0~...`) has passed
 * sensor validation; "-1" means the sensor JS has not run yet. A from-scratch
 * server fetch produces the latter, which the protected GraphQL POSTs reject.
 */
export function isAbckValidated(cookies: Record<string, string>): boolean {
  const abck = cookies["_abck"];
  if (!abck) return false;
  const segments = abck.split("~");
  return segments.length >= 2 && segments[1] === "0";
}

/** True if the jar has the cookies the API edge functionally requires. */
export function hasRequiredCookies(cookies: Record<string, string>): boolean {
  return Boolean(cookies["_abck"]) && Boolean(cookies["OT-SessionId"] ?? cookies["ak_bmsc"]);
}

export function humanizeAge(acquiredAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - acquiredAt) / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
