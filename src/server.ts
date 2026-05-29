import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { OpenTableConfig } from "./config.js";
import { APP_NAME, APP_VERSION } from "./meta.js";
import type { OpenTableClient } from "./opentable/client.js";
import { registerTools } from "./tools/index.js";

const INSTRUCTIONS = `Read-only OpenTable restaurant search and availability (anonymous, no account).

Typical flow:
1. Resolve a place to coordinates with opentable_autocomplete (or opentable_list_regions for metro/region ids).
2. Discover restaurants near those coordinates with opentable_nearby_restaurants — it returns restaurantIds plus name, cuisine, price, and rating.
3. Check tables with opentable_restaurant_availability (several restaurants at one date/time) or opentable_multi_day_availability (one restaurant across many days).

This server cannot book — it only reads availability. Availability slots are returned as raw, canonical data: each slot's dateTime is ISO-8601 LOCAL to the restaurant (no timezone — OpenTable supplies none), plus the raw timeOffsetMinutes. Format/zone times for display yourself as needed.

If a tool returns an AKAMAI_BLOCKED error, the saved session cookies are stale: run opentable_session_status to inspect, then re-capture a fresh Cookie header from a logged-out opentable.com browser session into OPENTABLE_COOKIE. A PERSISTED_QUERY_NOT_FOUND error means OpenTable deployed a new bundle and is usually self-healing on retry.`;

export function createServer(client: OpenTableClient, config: OpenTableConfig): McpServer {
  const server = new McpServer({ name: APP_NAME, version: APP_VERSION }, { instructions: INSTRUCTIONS });
  registerTools(server, client, config);
  return server;
}
