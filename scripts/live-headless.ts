/**
 * Live test for the headless session provider. Mints a session with a real
 * browser, then makes real OpenTable API calls through the Node client using
 * that session. Run: `npx tsx scripts/live-headless.ts` (HEADFUL=1 for a window).
 */
import { OpenTableClient } from "../src/opentable/client.js";
import { HeadlessSessionProvider } from "../src/opentable/headlessSession.js";
import { isAbckValidated } from "../src/opentable/session.js";
import type { Session, SessionProvider } from "../src/opentable/session.js";

class FixedProvider implements SessionProvider {
  readonly name = "fixed";
  constructor(private readonly session: Session) {}
  acquire(): Promise<Session> {
    return Promise.resolve(this.session);
  }
  refresh(): Promise<Session | null> {
    return Promise.resolve(null);
  }
  isLikelyValid(): boolean {
    return true;
  }
}

async function main(): Promise<void> {
  const headless = process.env.HEADFUL !== "1";
  console.log(`[headless test] launching Chrome (headless=${headless})...`);

  const provider = new HeadlessSessionProvider({
    origin: "https://www.opentable.com",
    channel: "chrome",
    headless,
  });

  const t0 = Date.now();
  const session = await provider.acquire();
  console.log(`[headless test] session minted in ${Date.now() - t0}ms`);
  console.log({
    source: session.source,
    abckPresent: Boolean(session.cookies["_abck"]),
    abckValidated: isAbckValidated(session.cookies),
    hasCsrf: session.csrfToken !== undefined,
    bundleVersion: session.bundleVersion,
    cookieNames: Object.keys(session.cookies).sort(),
    userAgent: session.userAgent,
  });

  const client = new OpenTableClient({
    databaseRegion: "NA",
    timeoutMs: 15_000,
    sessionProvider: new FixedProvider(session),
  });

  console.log("\n[headless test] autocomplete 'sushi' near SF...");
  const suggestions = await client.autocomplete({
    term: "sushi",
    latitude: 37.7749,
    longitude: -122.4194,
  });
  console.log(`  -> ${suggestions.length} suggestions:`, suggestions.slice(0, 5).map((s) => s.name));

  console.log("\n[headless test] nearby restaurants near SF...");
  const cards = await client.nearbyRestaurants({
    latitude: 37.7749,
    longitude: -122.4194,
    requestedDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
    requestedTime: "19:00",
    partySize: 2,
    requestDateTime: new Date().toISOString().slice(0, 19),
  });
  console.log(`  -> ${cards.length} restaurants:`, cards.slice(0, 5).map((c) => c.name));

  if (cards.length > 0 && cards[0]?.restaurantId) {
    const id = cards[0].restaurantId;
    console.log(`\n[headless test] availability for restaurantId ${id}...`);
    const avail = await client.restaurantsAvailability({
      restaurantIds: [id],
      date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      time: "19:00",
      partySize: 2,
    });
    console.log("  ->", JSON.stringify(avail, null, 2).slice(0, 800));
  }

  console.log("\n[headless test] SUCCESS — live calls went through.");
}

main().catch((err: unknown) => {
  console.error("[headless test] FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
