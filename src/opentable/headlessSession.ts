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

export interface HeadlessOptions {
  origin: string;
  /** Use installed Google Chrome ("chrome") or bundled Chromium (undefined). */
  channel?: string | undefined;
  /** Headless is more convenient but more detectable; headful is more reliable. */
  headless?: boolean;
  /** When headful, render the window offscreen so a background job isn't intrusive. */
  offscreen?: boolean;
  /** Search page to load (after the homepage) so the SERP fires gql calls. */
  bootstrapPath?: string;
  /**
   * Persistent browser profile dir. Reusing one across runs makes the browser
   * look like a returning visitor (better Akamai reputation) instead of a fresh
   * automation session every time.
   */
  userDataDir?: string | undefined;
  navigateTimeoutMs?: number;
  /** Minimum time to let the sensor JS post after load (ms). */
  settleMs?: number;
  /** Max time to poll for a validated `_abck` + captured CSRF token (ms). */
  maxWaitMs?: number;
  now?: () => number;
}

/**
 * Mints a fully validated session with a real browser: Playwright loads an
 * OpenTable search page so Akamai's sensor JS actually runs and upgrades `_abck`
 * to a validated state — the one thing a server-side fetch cannot do. It also
 * captures the live `x-csrf-token` straight off an outgoing `/dapi/` request and
 * scrapes the APQ hashes from the bundle. The resulting jar is handed to the
 * Node client for replay (same machine = same residential IP, same UA).
 *
 * Playwright is imported lazily so the package stays optional: if it (or a
 * browser) is unavailable, `acquire()` throws and the provider chain falls back.
 */
export class HeadlessSessionProvider implements SessionProvider {
  readonly name = "headless";

  private readonly origin: string;
  private readonly channel: string | undefined;
  private readonly headless: boolean;
  private readonly offscreen: boolean;
  private readonly bootstrapPath: string;
  private readonly userDataDir: string | undefined;
  private readonly navigateTimeoutMs: number;
  private readonly settleMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;

  constructor(options: HeadlessOptions) {
    this.origin = options.origin;
    this.channel = options.channel;
    this.headless = options.headless ?? true;
    this.offscreen = options.offscreen ?? false;
    this.bootstrapPath = options.bootstrapPath ?? defaultSearchPath();
    this.userDataDir = options.userDataDir;
    this.navigateTimeoutMs = options.navigateTimeoutMs ?? 45_000;
    this.settleMs = options.settleMs ?? 1500;
    this.maxWaitMs = options.maxWaitMs ?? 25_000;
    this.now = options.now ?? Date.now;
  }

  async acquire(): Promise<Session> {
    let chromium: typeof import("playwright-core").chromium;
    try {
      ({ chromium } = await import("playwright-core"));
    } catch (error) {
      throw new OpenTableError(
        "SESSION_UNAVAILABLE",
        "Playwright is not installed; cannot mint a session with the headless provider.",
        { cause: error },
      );
    }

    // Proven to earn full Akamai trust (incl. the strict availability endpoint).
    // It shows Chrome's cosmetic "unsupported flag" banner, but functionality wins.
    const args: string[] = ["--disable-blink-features=AutomationControlled"];
    // Headful but offscreen: render normally (sensor runs) without a visible window.
    if (!this.headless && this.offscreen) {
      args.push("--window-position=-3000,-3000", "--window-size=1280,900");
    }
    // Launch hardening:
    //  - chromiumSandbox:true -> keep Chrome's sandbox ON (Playwright defaults it
    //    off, injecting --no-sandbox: a security downgrade).
    //  - ignoreDefaultArgs ['--enable-automation','--disable-infobars'] -> drop the
    //    "controlled by automated test software" infobar.
    // NB: --disable-blink-features=AutomationControlled (in `args`) IS required to
    // earn full Akamai trust for the strict availability endpoint — without it the
    // session passes autocomplete but the availability endpoint 403s. It shows a
    // cosmetic "unsupported command-line flag" banner, which we accept.
    const launchOptions: Record<string, unknown> = {
      headless: this.headless,
      chromiumSandbox: true,
      // Both are Playwright defaults that trip Chrome's "unsupported flag" banner /
      // automation infobar; neither is needed for our flow.
      ignoreDefaultArgs: ["--enable-automation", "--disable-infobars"],
      args,
    };
    if (this.channel) launchOptions["channel"] = this.channel;

    const context = this.userDataDir
      ? await chromium.launchPersistentContext(this.userDataDir, launchOptions)
      : await (await chromium.launch(launchOptions)).newContext();

    try {
      // Hide the automation tell at the JS level (what Akamai's sensor reads),
      // instead of via --disable-blink-features which trips Chrome's flag banner.
      // Without this, Akamai grants a lower-trust session that the strict
      // availability endpoint rejects (even though autocomplete passes).
      await context.addInitScript(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => false });
      });

      const page = context.pages()[0] ?? (await context.newPage());

      // Capture the CSRF token off the first outgoing API request — that's the
      // exact token the app double-submits, so it's guaranteed valid.
      let csrfToken: string | undefined;
      context.on("request", (req) => {
        if (csrfToken || !req.url().includes("/dapi/")) return;
        const token = req.headers()["x-csrf-token"];
        if (token) csrfToken = token;
      });

      // Phase 1: land on the homepage like a real user. It is far less gated
      // than the deep search URL, and lets the Akamai sensor validate `_abck`.
      await this.gotoAndSettle(page, "/");
      await this.pollUntil(context, page, (jar) => isAbckValidated(jar), this.maxWaitMs / 2);

      // Phase 2: now that `_abck` is validated, the protected SERP loads, and its
      // gql calls give us the CSRF token.
      await this.gotoAndSettle(page, this.bootstrapPath);
      const cookies = await this.pollUntil(
        context,
        page,
        (jar) => isAbckValidated(jar) && csrfToken !== undefined,
        this.maxWaitMs,
      );

      const html = await page.content();
      if (!csrfToken) csrfToken = extractCsrfToken(html);

      const userAgent = await page.evaluate(() => navigator.userAgent);
      const { hashes, bundleVersion } = await this.scrapeHashes(page, html);

      return {
        cookies,
        csrfToken,
        apqHashes: hashes,
        bundleVersion: bundleVersion ?? extractBundleVersion(html),
        userAgent,
        acquiredAt: this.now(),
        source: this.name,
      };
    } finally {
      await context.close();
    }
  }

  private async gotoAndSettle(page: import("playwright-core").Page, path: string): Promise<void> {
    try {
      await page.goto(`${this.origin}${path}`, {
        waitUntil: "domcontentloaded",
        timeout: this.navigateTimeoutMs,
      });
    } catch {
      // navigation may be interrupted by client-side redirects; continue
    }
    await page.waitForTimeout(this.settleMs);
  }

  /** Poll cookies (nudging between checks) until `done` or the timeout. */
  private async pollUntil(
    context: import("playwright-core").BrowserContext,
    page: import("playwright-core").Page,
    done: (jar: Record<string, string>) => boolean,
    timeoutMs: number,
  ): Promise<Record<string, string>> {
    const deadline = this.now() + timeoutMs;
    let jar = await readCookies(context);
    while (!done(jar)) {
      if (this.now() >= deadline) break;
      await nudge(page);
      await page.waitForTimeout(1000);
      jar = await readCookies(context);
    }
    return jar;
  }

  refresh(_current: Session, _reason: RefreshReason): Promise<Session | null> {
    // Any failure reason is best fixed by minting a fresh browser session.
    return this.acquire();
  }

  isLikelyValid(session: Session): boolean {
    return (
      hasRequiredCookies(session.cookies) &&
      isAbckValidated(session.cookies) &&
      session.csrfToken !== undefined
    );
  }

  private async scrapeHashes(
    page: import("playwright-core").Page,
    html: string,
  ): Promise<{ hashes: Record<OpenTableOperation, string>; bundleVersion: string | undefined }> {
    const found: Partial<Record<OpenTableOperation, string>> = {};
    let bundleVersion = extractBundleVersion(html);

    const bundleUrls = extractBundleUrls(html, this.origin).slice(0, 4);
    for (const url of bundleUrls) {
      try {
        // Fetch the bundle from within the browser context (same cookies/UA).
        const source = await page.evaluate(async (u) => {
          const res = await fetch(u);
          return res.ok ? res.text() : "";
        }, url);
        if (!source) continue;
        bundleVersion = extractBundleVersion(url) ?? bundleVersion;
        Object.assign(found, extractApqHashesFromBundle(source));
      } catch {
        // best effort — pinned fallback covers any op we miss
      }
    }

    return { hashes: mergeApqHashes(found), bundleVersion };
  }
}

async function readCookies(
  context: import("playwright-core").BrowserContext,
): Promise<Record<string, string>> {
  const jar: Record<string, string> = {};
  for (const c of await context.cookies()) jar[c.name] = c.value;
  return jar;
}

/** Human-like input to encourage the Akamai sensor to post and validate. */
async function nudge(page: import("playwright-core").Page): Promise<void> {
  try {
    await page.mouse.move(200 + Math.floor(Math.random() * 400), 200 + Math.floor(Math.random() * 300));
    await page.mouse.wheel(0, 300);
  } catch {
    // page may be navigating; ignore
  }
}

/** A near-future SF search so the SERP hydrates and fires gql calls. */
function defaultSearchPath(): string {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
  return `/s?dateTime=${date}T19%3A00%3A00&covers=2&metroId=4`;
}
