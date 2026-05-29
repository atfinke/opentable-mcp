import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

/** All tools here are read-only and hit a third-party world. */
export const READ_ONLY_TOOL_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  openWorldHint: true,
};

/** Local date as `YYYY-MM-DD`. */
export function todayLocalDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Local datetime as `YYYY-MM-DDTHH:mm:ss` (no timezone — matches the API). */
export function nowLocalDateTime(now: Date = new Date()): string {
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(
    now.getSeconds(),
  ).padStart(2, "0")}`;
  return `${todayLocalDate(now)}T${time}`;
}

export const DEFAULT_TIME = "19:00";
export const DEFAULT_PARTY_SIZE = 2;
