import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { OpenTableError } from "../opentable/errors.js";

export function textResponse(data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function errorResponse(data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
    isError: true,
  };
}

/**
 * Run a tool body, converting OpenTableError (and anything else) into a
 * structured, machine-routable error result instead of throwing — so the
 * calling assistant can decide whether to retry or prompt the user.
 */
export async function runTool(
  fn: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return textResponse(await fn());
  } catch (error) {
    if (error instanceof OpenTableError) {
      return errorResponse(error.toResult());
    }
    return errorResponse({
      error: { code: "UNKNOWN", message: error instanceof Error ? error.message : String(error) },
    });
  }
}
