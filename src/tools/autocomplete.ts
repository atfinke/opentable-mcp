import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableConfig } from "../config.js";
import { OpenTableError } from "../opentable/errors.js";
import type { OpenTableClient } from "../opentable/client.js";
import { READ_ONLY_TOOL_ANNOTATIONS } from "./common.js";
import { runTool } from "./response.js";

export function registerAutocompleteTool(
  server: McpServer,
  client: OpenTableClient,
  config: OpenTableConfig,
): void {
  server.registerTool(
    "opentable_autocomplete",
    {
      title: "Autocomplete Search",
      description:
        "Resolve a free-text term (a city, neighborhood, cuisine, or restaurant name) into structured search anchors near a lat/long. Returns suggestions each carrying either an areaId (geohash) for a place or a metroId + term for a cuisine/keyword — feed these into other tools. If latitude/longitude are omitted, the configured default search center is used.",
      inputSchema: {
        term: z
          .string()
          .describe('Search text, e.g. "sushi", "north beach", "Tony\'s". Empty returns nearby defaults.'),
        latitude: z.number().optional().describe("Search center latitude (defaults to configured center)."),
        longitude: z.number().optional().describe("Search center longitude (defaults to configured center)."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        const latitude = args.latitude ?? config.defaultCenter?.latitude;
        const longitude = args.longitude ?? config.defaultCenter?.longitude;
        if (latitude === undefined || longitude === undefined) {
          throw new OpenTableError(
            "GRAPHQL_ERROR",
            "No search center available: pass latitude and longitude, or set OPENTABLE_DEFAULT_LATITUDE/LONGITUDE.",
          );
        }

        const results = await client.autocomplete({ term: args.term, latitude, longitude });
        const suggestions = results.map((r) => ({
          name: r.name ?? null,
          type: r.type ?? null,
          // For restaurants, `id` is the numeric restaurantId — feed it into
          // opentable_restaurant_availability / _multi_day_availability.
          restaurantId: r.type === "Restaurant" && r.id && /^\d+$/.test(r.id) ? Number(r.id) : null,
          neighborhood: r.neighborhoodName ?? null,
          latitude: r.latitude ?? r.query?.latitude ?? null,
          longitude: r.longitude ?? r.query?.longitude ?? null,
          metroId: r.metroId ?? (r.query?.metroId ? Number(r.query.metroId) : null),
          areaId: r.query?.areaId ?? null,
          term: r.query?.term ?? r.query?.originalTerm ?? null,
        }));
        return { center: { latitude, longitude }, count: suggestions.length, suggestions };
      }),
  );
}
