import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableClient } from "../opentable/client.js";
import { DEFAULT_PARTY_SIZE, DEFAULT_TIME, READ_ONLY_TOOL_ANNOTATIONS, todayLocalDate } from "./common.js";
import { runTool } from "./response.js";

export function registerRestaurantAvailabilityTool(server: McpServer, client: OpenTableClient): void {
  server.registerTool(
    "opentable_restaurant_availability",
    {
      title: "Check Restaurant Availability",
      description:
        "Check bookable time slots for one or more restaurants (by restaurantId) on a single date/time/party size. Returns, per restaurant, whether tables are available and the nearby time slots (each with the local time, slot type, and loyalty points). Use opentable_nearby_restaurants or opentable_autocomplete first to get restaurantIds.",
      inputSchema: {
        restaurantIds: z
          .array(z.number().int())
          .min(1)
          .max(50)
          .describe("OpenTable restaurant ids to check (1-50)."),
        date: z.string().optional().describe("Date YYYY-MM-DD (default: today)."),
        time: z.string().optional().describe('Time HH:mm 24h, local to the restaurant (default: "19:00").'),
        partySize: z.number().int().positive().optional().describe("Number of diners (default: 2)."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        const date = args.date ?? todayLocalDate();
        const time = args.time ?? DEFAULT_TIME;
        const partySize = args.partySize ?? DEFAULT_PARTY_SIZE;

        const availability = await client.restaurantsAvailability({
          restaurantIds: args.restaurantIds,
          date,
          time,
          partySize,
        });

        return { query: { date, time, partySize }, count: availability.length, availability };
      }),
  );
}
