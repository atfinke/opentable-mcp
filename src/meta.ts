export const APP_NAME = "opentable-mcp";
export const APP_VERSION = "0.1.0";

export const OPENTABLE_ORIGIN = "https://www.opentable.com";
export const GQL_PATH = "/dapi/fe/gql";

/**
 * The Safari User-Agent observed in the captured traffic. The session cookies
 * (especially the Akamai `_abck`) are minted against a specific UA, so replaying
 * a captured session must reuse the same UA or bot protection may reject it.
 */
export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15";
