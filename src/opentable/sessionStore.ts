import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { z } from "zod";

const StoredSessionSchema = z.object({
  cookies: z.record(z.string(), z.string()),
  csrfToken: z.string().optional(),
  apqHashes: z.record(z.string(), z.string()),
  bundleVersion: z.string().optional(),
  userAgent: z.string(),
  acquiredAt: z.number(),
  source: z.string(),
});

export type StoredSession = z.infer<typeof StoredSessionSchema>;

/**
 * Persists the merged session (cookie jar, CSRF, scraped APQ hashes) to disk so
 * the cached hashes and a still-valid cookie jar survive MCP server restarts.
 */
export class SessionStore {
  constructor(private readonly path: string) {}

  load(): StoredSession | null {
    try {
      const raw = readFileSync(this.path, "utf-8");
      return StoredSessionSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  save(session: StoredSession): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      writeFileSync(this.path, JSON.stringify(session, null, 2), { mode: 0o600 });
    } catch (error) {
      // Non-fatal: the session still works in memory for this run.
      console.error(
        `[opentable-mcp] Warning: failed to persist session to ${this.path}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
