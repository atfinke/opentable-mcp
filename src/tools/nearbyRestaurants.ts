import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableConfig } from "../config.js";
import type { OpenTableClient } from "../opentable/client.js";
import { DEFAULT_PARTY_SIZE, DEFAULT_TIME, nowLocalDateTime, READ_ONLY_TOOL_ANNOTATIONS, todayLocalDate } from "./common.js";
import { runTool } from "./response.js";

export function registerNearbyRestaurantsTool(
  server: McpServer,
  client: OpenTableClient,
  config: OpenTableConfig,
): void {
  server.registerTool(
    "opentable_nearby_restaurants",
    {
      title: "Discover Nearby Restaurants",
      description:
        "Discover restaurants near a lat/long, returning rich cards: name, restaurantId, neighborhood, cuisine, price band, rating, review count, phone, coordinates, photo, and profile URL. This is the primary discovery endpoint (OpenTable has no clean JSON search-results API). Pass the restaurantIds it returns into opentable_restaurant_availability to check tables. If latitude/longitude are omitted, the configured default center is used.",
      inputSchema: {
        latitude: z.number().optional().describe("Search center latitude (defaults to configured center)."),
        longitude: z.number().optional().describe("Search center longitude (defaults to configured center)."),
        date: z.string().optional().describe("Target date YYYY-MM-DD (default: today)."),
        time: z.string().optional().describe('Target time HH:mm 24h (default: "19:00").'),
        partySize: z.number().int().positive().optional().describe("Number of diners (default: 2)."),
        anchorRestaurantId: z
          .number()
          .int()
          .optional()
          .describe("Optional restaurant id to anchor the 'you may also like' list around."),
        limit: z.number().int().positive().max(50).optional().describe("Max restaurants to return (default: 15)."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        const latitude = args.latitude ?? config.defaultCenter?.latitude;
        const longitude = args.longitude ?? config.defaultCenter?.longitude;
        if (latitude === undefined || longitude === undefined) {
          return {
            error: {
              code: "GRAPHQL_ERROR",
              message:
                "No search center available: pass latitude and longitude, or set OPENTABLE_DEFAULT_LATITUDE/LONGITUDE. Tip: use opentable_autocomplete to resolve a place name to coordinates.",
            },
          };
        }

        const date = args.date ?? todayLocalDate();
        const time = args.time ?? DEFAULT_TIME;
        const partySize = args.partySize ?? DEFAULT_PARTY_SIZE;
        const ridsPerList = args.limit ?? 15;

        const cards = await client.nearbyRestaurants({
          latitude,
          longitude,
          requestedDate: date,
          requestedTime: time,
          partySize,
          requestDateTime: nowLocalDateTime(),
          ridsPerList,
          ...(args.anchorRestaurantId !== undefined && { anchorRestaurantId: args.anchorRestaurantId }),
        });

        const restaurants = cards.slice(0, ridsPerList).map((r) => ({
          restaurantId: r.restaurantId ?? null,
          name: r.name ?? null,
          neighborhood: r.neighborhood?.name ?? null,
          cuisine: r.primaryCuisine?.name ?? null,
          priceBandId: r.priceBand?.priceBandId ?? null,
          currencySymbol: r.priceBand?.currencySymbol ?? null,
          rating: r.statistics?.reviews?.ratings?.overall?.rating ?? null,
          reviewCount: r.statistics?.reviews?.allTimeTextReviewCount ?? null,
          phone: r.contactInformation?.formattedPhoneNumber ?? null,
          latitude: r.coordinates?.latitude ?? null,
          longitude: r.coordinates?.longitude ?? null,
          photoUrl: r.photos?.profile?.medium?.url ?? null,
          profileUrl: r.urls?.profileLink?.link ?? null,
        }));

        return {
          center: { latitude, longitude },
          query: { date, time, partySize },
          count: restaurants.length,
          restaurants,
        };
      }),
  );
}
