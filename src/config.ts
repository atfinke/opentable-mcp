import { z } from "zod";

import { DEFAULT_USER_AGENT } from "./meta.js";

const envSchema = z.object({
  /**
   * A full `Cookie` header value captured from a logged-out opentable.com
   * browser session (Proxyman / DevTools). This is the spine of the session:
   * it carries the Akamai-validated `_abck` cookie that a plain server-side
   * fetch cannot mint on its own. Optional, but without it the HTTP bootstrap
   * provider may be challenged by Akamai bot protection.
   */
  OPENTABLE_COOKIE: z.string().trim().min(1).optional(),
  /**
   * The `x-csrf-token` UUID captured alongside the cookies. Optional — the HTTP
   * bootstrap provider will try to scrape a fresh one from the page if absent.
   */
  OPENTABLE_CSRF_TOKEN: z.string().trim().min(1).optional(),
  /** Override the User-Agent. MUST match the UA the captured cookies were minted with. */
  OPENTABLE_USER_AGENT: z.string().trim().min(1).default(DEFAULT_USER_AGENT),
  /** Where to persist the scraped/merged session (cookies, csrf, APQ hashes). */
  OPENTABLE_SESSION_STORE_PATH: z.string().trim().min(1).optional(),
  /** Enable the HTTP bootstrap provider that scrapes the SSR page for fresh tokens. */
  OPENTABLE_HTTP_BOOTSTRAP: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /**
   * Let the server mint a fresh session with an offscreen browser when the
   * cached session is missing/blocked (lazy, failure-driven — no scheduler).
   * Requires Playwright + a local browser.
   */
  OPENTABLE_AUTO_REFRESH: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Default availability backend region. Observed: "NA" (North America). */
  OPENTABLE_DATABASE_REGION: z.string().trim().min(1).default("NA"),
  /** Browser channel for the headless refresh job ("chrome" uses installed Chrome). */
  OPENTABLE_BROWSER_CHANNEL: z.string().trim().min(1).default("chrome"),
  /** Persistent browser profile dir for the refresh job (returning-visitor reputation). */
  OPENTABLE_BROWSER_PROFILE_DIR: z.string().trim().min(1).optional(),
  /**
   * Run the refresh browser with a visible window. Required true in practice —
   * Akamai blocks true-headless Chromium at the HTTP/2 layer.
   */
  OPENTABLE_HEADLESS_HEADFUL: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Render the (headful) refresh browser offscreen so a background job isn't intrusive. */
  OPENTABLE_BROWSER_OFFSCREEN: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Optional default search center used by autocomplete when none is supplied. */
  OPENTABLE_DEFAULT_LATITUDE: z.coerce.number().optional(),
  OPENTABLE_DEFAULT_LONGITUDE: z.coerce.number().optional(),
  OPENTABLE_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(120_000)
    .default(15_000),
});

export interface OpenTableConfig {
  capturedCookie: string | undefined;
  capturedCsrfToken: string | undefined;
  userAgent: string;
  sessionStorePath: string;
  httpBootstrap: boolean;
  autoRefresh: boolean;
  databaseRegion: string;
  browserChannel: string;
  browserProfileDir: string;
  headlessHeadful: boolean;
  browserOffscreen: boolean;
  defaultCenter: { latitude: number; longitude: number } | undefined;
  request: { timeoutMs: number };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): OpenTableConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid OpenTable MCP configuration: ${message}`);
  }

  const home = env.HOME ?? env.USERPROFILE ?? "";
  const defaultStorePath = `${home}/.config/opentable-mcp/session.json`;

  const data = parsed.data;
  const defaultCenter =
    data.OPENTABLE_DEFAULT_LATITUDE !== undefined &&
    data.OPENTABLE_DEFAULT_LONGITUDE !== undefined
      ? {
          latitude: data.OPENTABLE_DEFAULT_LATITUDE,
          longitude: data.OPENTABLE_DEFAULT_LONGITUDE,
        }
      : undefined;

  return {
    capturedCookie: data.OPENTABLE_COOKIE,
    capturedCsrfToken: data.OPENTABLE_CSRF_TOKEN,
    userAgent: data.OPENTABLE_USER_AGENT,
    sessionStorePath: data.OPENTABLE_SESSION_STORE_PATH ?? defaultStorePath,
    httpBootstrap: data.OPENTABLE_HTTP_BOOTSTRAP,
    autoRefresh: data.OPENTABLE_AUTO_REFRESH,
    databaseRegion: data.OPENTABLE_DATABASE_REGION,
    browserChannel: data.OPENTABLE_BROWSER_CHANNEL,
    browserProfileDir:
      data.OPENTABLE_BROWSER_PROFILE_DIR ?? `${home}/.config/opentable-mcp/browser-profile`,
    headlessHeadful: data.OPENTABLE_HEADLESS_HEADFUL,
    browserOffscreen: data.OPENTABLE_BROWSER_OFFSCREEN,
    defaultCenter,
    request: { timeoutMs: data.OPENTABLE_REQUEST_TIMEOUT_MS },
  };
}
