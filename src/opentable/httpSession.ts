import { OpenTableError } from "./errors.js";
import {
  extractApqHashesFromBundle,
  extractBundleUrls,
  extractBundleVersion,
  extractCsrfToken,
  mergeApqHashes,
  type OpenTableOperation,
} from "./persistedQueries.js";
import {
  hasRequiredCookies,
  isAbckValidated,
  type RefreshReason,
  type Session,
  type SessionProvider,
} from "./session.js";

type FetchImpl = typeof globalThis.fetch;

export interface HttpBootstrapOptions {
  origin: string;
  userAgent: string;
  timeoutMs: number;
  /** Captured cookie jar whose validated `_abck` is overlaid onto scraped cookies. */
  capturedCookies?: Record<string, string> | undefined;
  /** Page to bootstrap from. Defaults to the home page. */
  bootstrapPath?: string;
  fetchImpl?: FetchImpl;
  now?: () => number;
  /** How many bundle chunks to scan for hashes (bounded for politeness). */
  maxBundleScans?: number;
}

/**
 * Bootstraps a session by loading an SSR page like a browser: it harvests the
 * fresh short-lived Akamai cookies (`ak_bmsc`, `bm_*`) and the per-page-load
 * CSRF token, scrapes APQ hashes from the JS bundle (deploy resilience), then
 * overlays the captured, sensor-validated `_abck` so the protected GraphQL POSTs
 * are accepted. It cannot, on its own, mint a validated `_abck`.
 */
export class HttpBootstrapSessionProvider implements SessionProvider {
  readonly name = "http";

  private readonly origin: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly capturedCookies: Record<string, string>;
  private readonly bootstrapPath: string;
  private readonly fetchImpl: FetchImpl;
  private readonly now: () => number;
  private readonly maxBundleScans: number;

  constructor(options: HttpBootstrapOptions) {
    this.origin = options.origin;
    this.userAgent = options.userAgent;
    this.timeoutMs = options.timeoutMs;
    this.capturedCookies = options.capturedCookies ?? {};
    this.bootstrapPath = options.bootstrapPath ?? "/";
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    this.maxBundleScans = options.maxBundleScans ?? 3;
  }

  async acquire(): Promise<Session> {
    const { html, cookies } = await this.fetchPage(this.bootstrapPath);
    const csrfToken = extractCsrfToken(html);
    const { hashes, bundleVersion } = await this.scrapeHashes(html);

    return {
      cookies: this.overlayCaptured(cookies),
      csrfToken,
      apqHashes: hashes,
      bundleVersion: bundleVersion ?? extractBundleVersion(html),
      userAgent: this.userAgent,
      acquiredAt: this.now(),
      source: this.name,
    };
  }

  async refresh(current: Session, reason: RefreshReason): Promise<Session | null> {
    if (reason.kind === "persisted-query-not-found") {
      // Deploy happened — re-scrape hashes only, keep the (still-valid) cookies.
      const { html } = await this.fetchPage(this.bootstrapPath);
      const { hashes, bundleVersion } = await this.scrapeHashes(html);
      return {
        ...current,
        apqHashes: hashes,
        bundleVersion: bundleVersion ?? current.bundleVersion,
        acquiredAt: this.now(),
        source: this.name,
      };
    }

    if (reason.kind === "csrf-rejected") {
      const { html, cookies } = await this.fetchPage(this.bootstrapPath);
      const csrfToken = extractCsrfToken(html);
      return {
        ...current,
        cookies: this.overlayCaptured(cookies),
        csrfToken: csrfToken ?? current.csrfToken,
        acquiredAt: this.now(),
        source: this.name,
      };
    }

    // akamai-blocked / expired / manual -> full re-bootstrap.
    return this.acquire();
  }

  isLikelyValid(session: Session): boolean {
    return (
      hasRequiredCookies(session.cookies) &&
      isAbckValidated(session.cookies) &&
      session.csrfToken !== undefined
    );
  }

  /** Overlay the captured validated `_abck` (and session identity) onto a scraped jar. */
  private overlayCaptured(scraped: Record<string, string>): Record<string, string> {
    const merged = { ...scraped };
    const captured = this.capturedCookies;
    if (captured["_abck"]) merged["_abck"] = captured["_abck"];
    for (const key of ["OT-SessionId", "OT-Interactive-SessionId"]) {
      const value = captured[key];
      if (value && !merged[key]) merged[key] = value;
    }
    return merged;
  }

  private async fetchPage(
    path: string,
  ): Promise<{ html: string; cookies: Record<string, string> }> {
    const url = `${this.origin}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent": this.userAgent,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new OpenTableError("NETWORK_ERROR", `Failed to load ${url} for session bootstrap.`, {
        cause: error,
      });
    }

    if (!response.ok) {
      throw new OpenTableError(
        "HTTP_ERROR",
        `Session bootstrap GET ${url} returned ${response.status}.`,
      );
    }

    const cookies: Record<string, string> = {};
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const sc of setCookies) {
      const first = sc.split(";", 1)[0] ?? "";
      const eq = first.indexOf("=");
      if (eq > 0) cookies[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }

    const html = await response.text();
    return { html, cookies };
  }

  private async scrapeHashes(
    html: string,
  ): Promise<{ hashes: Record<OpenTableOperation, string>; bundleVersion: string | undefined }> {
    const found: Partial<Record<OpenTableOperation, string>> = {};
    let bundleVersion = extractBundleVersion(html);

    const bundleUrls = extractBundleUrls(html, this.origin).slice(0, this.maxBundleScans);
    for (const bundleUrl of bundleUrls) {
      try {
        const res = await this.fetchImpl(bundleUrl, {
          method: "GET",
          headers: { "User-Agent": this.userAgent },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) continue;
        const source = await res.text();
        bundleVersion = extractBundleVersion(bundleUrl) ?? bundleVersion;
        Object.assign(found, extractApqHashesFromBundle(source));
      } catch {
        // Best effort: fall back to pinned hashes for any op we couldn't scrape.
      }
    }

    return { hashes: mergeApqHashes(found), bundleVersion };
  }
}
