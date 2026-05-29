import { FALLBACK_APQ_HASHES, mergeApqHashes } from "./persistedQueries.js";
import {
  hasRequiredCookies,
  parseCookieHeader,
  type RefreshReason,
  type Session,
  type SessionProvider,
} from "./session.js";

export interface CapturedSessionOptions {
  /** Raw Cookie header captured from a logged-out browser session. */
  cookieHeader: string;
  /** Captured x-csrf-token, if any. */
  csrfToken: string | undefined;
  userAgent: string;
  /** Optional scraped hashes to seed (e.g. from the on-disk store). */
  apqHashesSeed?: Partial<Record<string, string>> | undefined;
  /** Clock injection for tests. */
  now?: () => number;
}

/**
 * Replays a user-supplied captured cookie jar verbatim. This is the spine of the
 * session strategy: the captured `_abck` was minted by a real browser that ran
 * Akamai's sensor JS, so it is already validated — something a server-side fetch
 * cannot reliably reproduce.
 */
export class CapturedSessionProvider implements SessionProvider {
  readonly name = "captured";

  private readonly cookies: Record<string, string>;
  private readonly csrfToken: string | undefined;
  private readonly userAgent: string;
  private readonly apqHashes: Record<string, string>;
  private readonly now: () => number;

  constructor(options: CapturedSessionOptions) {
    this.cookies = parseCookieHeader(options.cookieHeader);
    this.csrfToken = options.csrfToken;
    this.userAgent = options.userAgent;
    this.apqHashes = options.apqHashesSeed
      ? mergeApqHashes(options.apqHashesSeed as Partial<Record<never, string>>)
      : { ...FALLBACK_APQ_HASHES };
    this.now = options.now ?? Date.now;
  }

  acquire(): Promise<Session> {
    return Promise.resolve(this.toSession());
  }

  refresh(_current: Session, reason: RefreshReason): Promise<Session | null> {
    // Captured cookies are static; we can only re-offer them as a verbatim
    // replay for bot blocks. A stale deploy hash is not something we can fix.
    if (reason.kind === "persisted-query-not-found") return Promise.resolve(null);
    return Promise.resolve(this.toSession());
  }

  isLikelyValid(session: Session): boolean {
    return hasRequiredCookies(session.cookies);
  }

  private toSession(): Session {
    return {
      cookies: { ...this.cookies },
      csrfToken: this.csrfToken,
      apqHashes: { ...this.apqHashes },
      bundleVersion: undefined,
      userAgent: this.userAgent,
      acquiredAt: this.now(),
      source: this.name,
    };
  }
}
