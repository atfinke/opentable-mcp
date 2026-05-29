import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { OpenTableClient } from "../opentable/client.js";
import { READ_ONLY_TOOL_ANNOTATIONS } from "./common.js";
import { runTool } from "./response.js";

export function registerSessionStatusTool(server: McpServer, client: OpenTableClient): void {
  server.registerTool(
    "opentable_session_status",
    {
      title: "Session Diagnostics",
      description:
        "Inspect the current OpenTable session: which provider produced it, whether the Akamai _abck cookie is present and validated, whether a CSRF token and APQ hashes are loaded, and the session age. Pass refresh=true to force a re-bootstrap. Use this to diagnose AKAMAI_BLOCKED errors before re-capturing cookies.",
      inputSchema: {
        refresh: z.boolean().optional().describe("Force a session re-bootstrap before reporting status."),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) =>
      runTool(async () => {
        if (args.refresh === true) {
          await client.refreshSession();
        }
        return client.sessionStatus();
      }),
  );
}
