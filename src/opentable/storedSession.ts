import {
  hasRequiredCookies,
  isAbckValidated,
  type RefreshReason,
  type Session,
  type SessionProvider,
} from "./session.js";
import type { SessionStore } from "./sessionStore.js";

export interface StoredSessionOptions {
  store: SessionStore;
  /** Consider a stored session stale past this age (ms). */
  maxAgeMs?: number;
  now?: () => number;
}

/**
 * Reads a session previously minted by the headless refresh job and persisted to
 * disk. This is how the browser work is decoupled from the server: a background
 * job runs Playwright and writes the validated cookie jar here; the MCP server
 * just loads it. Returns a session even when stale (so the request can surface a
 * real error), but reports stale ones as not-likely-valid so the chain prefers a
 * fresher provider.
 */
export class StoredSessionProvider implements SessionProvider {
  readonly name = "stored";

  private readonly store: SessionStore;
  private readonly maxAgeMs: number;
  private readonly now: () => number;

  constructor(options: StoredSessionOptions) {
    this.store = options.store;
    // Generous by default: we lean on actual request failures (403 -> headless
    // refresh) rather than proactively re-minting on a short timer.
    this.maxAgeMs = options.maxAgeMs ?? 6 * 60 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  acquire(): Promise<Session> {
    const stored = this.store.load();
    if (!stored) {
      return Promise.reject(new Error("No stored session on disk."));
    }
    return Promise.resolve({
      cookies: stored.cookies,
      csrfToken: stored.csrfToken,
      apqHashes: stored.apqHashes as Record<string, string>,
      bundleVersion: stored.bundleVersion,
      userAgent: stored.userAgent,
      acquiredAt: stored.acquiredAt,
      source: this.name,
    });
  }

  refresh(_current: Session, _reason: RefreshReason): Promise<Session | null> {
    // The stored provider cannot mint a new session — the background job does.
    // Re-read in case the job refreshed the file since we last loaded.
    return this.acquire().catch(() => null);
  }

  isLikelyValid(session: Session): boolean {
    return (
      hasRequiredCookies(session.cookies) &&
      isAbckValidated(session.cookies) &&
      session.csrfToken !== undefined &&
      this.now() - session.acquiredAt < this.maxAgeMs
    );
  }
}
