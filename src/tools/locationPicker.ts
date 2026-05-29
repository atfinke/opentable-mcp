import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableClient } from "../opentable/client.js";
import { READ_ONLY_TOOL_ANNOTATIONS } from "./common.js";
import { runTool } from "./response.js";

export function registerLocationPickerTool(server: McpServer, client: OpenTableClient): void {
  server.registerTool(
    "opentable_list_regions",
    {
      title: "List Metros & Regions",
      description:
        "Return OpenTable's metro -> macro (sub-region) geography for a given metro, including each area's id, name, and restaurant count. Useful for mapping metroId/region names to ids (e.g. metroId 4 = San Francisco Bay Area, 8 = New York City; Manhattan macroId 16).",
      inputSchema: {
        metroId: z.number().int().describe("Metro id to expand, e.g. 4 (SF Bay Area), 8 (NYC)."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        const metros = await client.locationPicker({ metroId: args.metroId });
        const normalized = (metros ?? []).map((m) => ({
          name: m.name ?? null,
          metroId: m.metroId ?? null,
          restaurantCount: m.statistics?.restaurantCount ?? null,
          startPage: m.urls?.startPageLink?.link ?? null,
          macros: (m.macros ?? []).map((mac) => ({
            name: mac.name ?? null,
            macroId: mac.macroId ?? null,
            active: mac.active ?? null,
            restaurantCount: mac.statistics?.restaurantCount ?? null,
            startPage: mac.urls?.startPageLink?.link ?? null,
          })),
        }));
        return { count: normalized.length, metros: normalized };
      }),
  );
}
