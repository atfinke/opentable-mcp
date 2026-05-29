import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableClient } from "../opentable/client.js";
import { DEFAULT_PARTY_SIZE, READ_ONLY_TOOL_ANNOTATIONS, todayLocalDate } from "./common.js";
import { runTool } from "./response.js";

export function registerMultiDayAvailabilityTool(server: McpServer, client: OpenTableClient): void {
  server.registerTool(
    "opentable_multi_day_availability",
    {
      title: "Scan Availability Across Days",
      description:
        "Scan a single restaurant's availability forward across many days (the 'next available date' calendar view). Returns available days with their time slots, plus any reasons no times were found (e.g. AboveMaxPartySize). Good for 'when can I get a table at X for N people?'.",
      inputSchema: {
        restaurantId: z.number().int().describe("OpenTable restaurant id."),
        date: z.string().optional().describe("Start date YYYY-MM-DD (default: today)."),
        time: z.string().optional().describe('Anchor time HH:mm 24h (default: "00:00" to scan the whole day).'),
        partySize: z.number().int().positive().optional().describe("Number of diners (default: 2)."),
        forwardDays: z.number().int().positive().max(365).optional().describe("Days to scan forward (default: 95)."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        const date = args.date ?? todayLocalDate();
        const time = args.time ?? "00:00";
        const partySize = args.partySize ?? DEFAULT_PARTY_SIZE;

        const result = await client.multiDayAvailability({
          restaurantId: args.restaurantId,
          date,
          time,
          partySize,
          ...(args.forwardDays !== undefined && { forwardDays: args.forwardDays }),
        });

        return {
          restaurantId: args.restaurantId,
          query: { date, time, partySize, forwardDays: args.forwardDays ?? 95 },
          availableDayCount: result.days.length,
          days: result.days,
          noTimesReasons: result.noTimesReasons,
        };
      }),
  );
}
