import type { OpenTableConfig } from "../config.js";
import { CapturedSessionProvider } from "./capturedSession.js";
import { ChainedSessionProvider } from "./chainedSession.js";
import { HeadlessSessionProvider } from "./headlessSession.js";
import { HttpBootstrapSessionProvider } from "./httpSession.js";
import { parseCookieHeader, type SessionProvider } from "./session.js";
import { SessionStore } from "./sessionStore.js";
import { StoredSessionProvider } from "./storedSession.js";
import { OPENTABLE_ORIGIN } from "../meta.js";

/**
 * Assemble the session provider chain (tried in order, first valid session wins):
 *   1. stored   — session minted earlier by the headless refresh and saved to disk
 *      (usually valid and instant).
 *   2. captured — verbatim replay of an OPENTABLE_COOKIE the user pasted.
 *   3. http     — page scrape that overlays the captured validated _abck (only
 *      useful when a captured cookie is present).
 *   4. headless — last resort: mint a fresh, validated session with an offscreen
 *      browser. Lazy/failure-driven — only runs when nothing above is valid or a
 *      request gets blocked (no scheduler).
 */
export function createSessionProvider(config: OpenTableConfig): {
  provider: SessionProvider;
  store: SessionStore;
} {
  const store = new SessionStore(config.sessionStorePath);
  const apqHashesSeed = store.load()?.apqHashes;

  const capturedCookies = config.capturedCookie
    ? parseCookieHeader(config.capturedCookie)
    : undefined;

  const providers: SessionProvider[] = [];

  // 1. Disk session (from a prior headless mint). Self-skips when absent.
  providers.push(new StoredSessionProvider({ store }));

  // 2 & 3. Captured cookie replay, and the HTTP overlay that only adds value when
  // a captured (validated) _abck exists to overlay.
  if (config.capturedCookie) {
    providers.push(
      new CapturedSessionProvider({
        cookieHeader: config.capturedCookie,
        csrfToken: config.capturedCsrfToken,
        userAgent: config.userAgent,
        apqHashesSeed,
      }),
    );
    if (config.httpBootstrap) {
      providers.push(
        new HttpBootstrapSessionProvider({
          origin: OPENTABLE_ORIGIN,
          userAgent: config.userAgent,
          timeoutMs: config.request.timeoutMs,
          capturedCookies,
        }),
      );
    }
  }

  // 4. Headless auto-refresh (offscreen) — the thing that can always mint a valid
  // session. Runs only when reached (i.e. nothing above is valid / on a block).
  if (config.autoRefresh) {
    providers.push(
      new HeadlessSessionProvider({
        origin: OPENTABLE_ORIGIN,
        channel: config.browserChannel,
        headless: !config.headlessHeadful,
        offscreen: config.browserOffscreen,
        userDataDir: config.browserProfileDir,
        navigateTimeoutMs: config.request.timeoutMs * 3,
      }),
    );
  }

  // Guarantee at least one network-capable provider so the server can start and
  // return actionable errors even with auto-refresh off and no captured cookie.
  if (providers.length === 1) {
    providers.push(
      new HttpBootstrapSessionProvider({
        origin: OPENTABLE_ORIGIN,
        userAgent: config.userAgent,
        timeoutMs: config.request.timeoutMs,
      }),
    );
  }

  return { provider: new ChainedSessionProvider(providers), store };
}
