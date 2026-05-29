/**
 * Mints a fresh, Akamai-validated OpenTable session with a real browser and
 * writes it to the on-disk session store the MCP server reads from. This is the
 * job to run in the background (on a schedule, or when the current token
 * expires). Akamai blocks true-headless Chromium, so it runs headful by default
 * — a browser window opens briefly, loads opentable.com, and closes.
 *
 * Run: `npx tsx scripts/refresh-session.ts`
 */
import "dotenv/config";

import { loadConfig } from "../src/config.js";
import { HeadlessSessionProvider } from "../src/opentable/headlessSession.js";
import { isAbckValidated } from "../src/opentable/session.js";
import { SessionStore } from "../src/opentable/sessionStore.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new SessionStore(config.sessionStorePath);

  const provider = new HeadlessSessionProvider({
    origin: "https://www.opentable.com",
    channel: config.browserChannel,
    headless: !config.headlessHeadful,
    offscreen: config.browserOffscreen,
    userDataDir: config.browserProfileDir,
    navigateTimeoutMs: config.request.timeoutMs * 3,
  });

  const t0 = Date.now();
  const session = await provider.acquire();
  const validated = isAbckValidated(session.cookies);

  if (!validated || session.csrfToken === undefined) {
    console.error(
      `[refresh-session] WARNING: minted session looks incomplete (abckValidated=${validated}, ` +
        `hasCsrf=${session.csrfToken !== undefined}). Saving anyway.`,
    );
  }

  store.save({
    cookies: session.cookies,
    apqHashes: session.apqHashes,
    userAgent: session.userAgent,
    acquiredAt: session.acquiredAt,
    source: session.source,
    ...(session.csrfToken !== undefined && { csrfToken: session.csrfToken }),
    ...(session.bundleVersion !== undefined && { bundleVersion: session.bundleVersion }),
  });

  console.error(
    `[refresh-session] OK in ${Date.now() - t0}ms — saved to ${config.sessionStorePath} ` +
      `(abckValidated=${validated}, hasCsrf=${session.csrfToken !== undefined}, bundle=${session.bundleVersion ?? "?"}).`,
  );
}

main().catch((err: unknown) => {
  console.error("[refresh-session] FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
