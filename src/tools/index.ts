import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { OpenTableConfig } from "../config.js";
import type { OpenTableClient } from "../opentable/client.js";
import { registerAutocompleteTool } from "./autocomplete.js";
import { registerLocationPickerTool } from "./locationPicker.js";
import { registerMultiDayAvailabilityTool } from "./multiDayAvailability.js";
import { registerNearbyRestaurantsTool } from "./nearbyRestaurants.js";
import { registerRestaurantAvailabilityTool } from "./restaurantAvailability.js";
import { registerSessionStatusTool } from "./sessionStatus.js";

export function registerTools(
  server: McpServer,
  client: OpenTableClient,
  config: OpenTableConfig,
): void {
  registerAutocompleteTool(server, client, config);
  registerLocationPickerTool(server, client);
  registerNearbyRestaurantsTool(server, client, config);
  registerRestaurantAvailabilityTool(server, client);
  registerMultiDayAvailabilityTool(server, client);
  registerSessionStatusTool(server, client);
}
