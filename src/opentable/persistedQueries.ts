/**
 * OpenTable's read APIs are Apollo persisted queries (APQ): the client sends only
 * `operationName` + `variables` + a `sha256Hash`, never the query text. The hashes
 * are baked into the versioned JS bundle (`/static/cfe/<n>/...`) and rotate on
 * deploys, after which the server answers `PersistedQueryNotFound`.
 *
 * Strategy: ship a last-known-good hash table (captured from bundle `cfe/15`), and
 * scrape fresh hashes out of the live bundle when available so we survive deploys.
 */

export type OpenTableOperation =
  | "Autocomplete"
  | "LocationPicker"
  | "RestaurantsAvailability"
  | "RestaurantMultiDayAvailability"
  | "NoAvailabilityRestaurants"
  | "RestaurantsMessages";

export const OPERATIONS: readonly OpenTableOperation[] = [
  "Autocomplete",
  "LocationPicker",
  "RestaurantsAvailability",
  "RestaurantMultiDayAvailability",
  "NoAvailabilityRestaurants",
  "RestaurantsMessages",
];

/** Last-known-good hashes from bundle `/static/cfe/15/` (captured 2026-05). */
export const FALLBACK_APQ_HASHES: Record<OpenTableOperation, string> = {
  Autocomplete: "fe1d118abd4c227750693027c2414d43014c2493f64f49bcef5a65274ce9c3c3",
  LocationPicker: "0874f3998d8c3bf2a59575a27850342d1326e071cfd1366957bd1caecb2a2fd8",
  RestaurantsAvailability: "cbcf4838a9b399f742e3741785df64560a826d8d3cc2828aa01ab09a8455e29e",
  RestaurantMultiDayAvailability:
    "e205414868b1d28d99f1f6a97693423f478dc95f5b8d6cdebb185fc0ec4ad0f6",
  NoAvailabilityRestaurants: "63dd75293fa235eb5071dffa0b7d98d4b545726877d81d7935e6925a6be9c085",
  RestaurantsMessages: "9f6f582f1444c0a005c15191cf2a605d8ad96de88a21c55b4869c9a3cf2dd1d1",
};

const SIXTY_FOUR_HEX = "[a-f0-9]{64}";

/**
 * Find JS bundle URLs referenced by an SSR HTML page. Returns absolute URLs on
 * www.opentable.com, deduped, preferring same-origin `/static/cfe/...` chunks.
 */
export function extractBundleUrls(html: string, origin: string): string[] {
  const urls = new Set<string>();
  const re = /(?:https:\/\/www\.opentable\.com)?(\/static\/cfe\/[^"'\\\s)]+?\.js)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const path = m[1];
    if (path) urls.add(`${origin}${path}`);
  }
  return [...urls];
}

/** Best-effort: derive a bundle version tag (e.g. "cfe/15") from a page or URL. */
export function extractBundleVersion(text: string): string | undefined {
  const m = text.match(/\/static\/(cfe\/\d+)\//);
  return m?.[1];
}

/**
 * Scan JS source for `operationName -> sha256Hash` pairs. Matches the two shapes
 * Apollo emits in minified bundles:
 *   {operationName:"Foo", ... sha256Hash:"<64hex>"}
 *   sha256Hash:"<64hex>", ... operationName:"Foo"
 * Only operations we care about are returned.
 */
export function extractApqHashesFromBundle(
  source: string,
): Partial<Record<OpenTableOperation, string>> {
  const found: Partial<Record<OpenTableOperation, string>> = {};

  for (const op of OPERATIONS) {
    // operationName before hash
    const forward = new RegExp(
      `["']${op}["'][\\s\\S]{0,400}?sha256Hash["']?\\s*[:=]\\s*["'](${SIXTY_FOUR_HEX})["']`,
    );
    // hash before operationName
    const backward = new RegExp(
      `sha256Hash["']?\\s*[:=]\\s*["'](${SIXTY_FOUR_HEX})["'][\\s\\S]{0,400}?["']${op}["']`,
    );
    const hit = source.match(forward) ?? source.match(backward);
    if (hit?.[1]) found[op] = hit[1];
  }

  return found;
}

const CSRF_UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/**
 * Scrape the per-page-load CSRF token out of an SSR HTML document. OpenTable
 * injects it into the hydration state (not a cookie); also try a meta tag.
 */
export function extractCsrfToken(html: string): string | undefined {
  const patterns = [
    new RegExp(`"csrfToken"\\s*:\\s*"(${CSRF_UUID})"`),
    new RegExp(`"csrf"\\s*:\\s*"(${CSRF_UUID})"`),
    new RegExp(`"x-csrf-token"\\s*:\\s*"(${CSRF_UUID})"`, "i"),
    new RegExp(`<meta[^>]+name=["']csrf-token["'][^>]+content=["'](${CSRF_UUID})["']`, "i"),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

/** Merge scraped hashes over the fallback table so missing ops still resolve. */
export function mergeApqHashes(
  scraped: Partial<Record<OpenTableOperation, string>>,
): Record<OpenTableOperation, string> {
  return { ...FALLBACK_APQ_HASHES, ...scraped };
}
