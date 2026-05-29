import "dotenv/config";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig } from "./config.js";
import { APP_NAME } from "./meta.js";
import { OpenTableClient } from "./opentable/client.js";
import { createSessionProvider } from "./opentable/factory.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const { provider, store } = createSessionProvider(config);

  const client = new OpenTableClient({
    databaseRegion: config.databaseRegion,
    timeoutMs: config.request.timeoutMs,
    sessionProvider: provider,
    store,
  });

  const server = createServer(client, config);
  await server.connect(new StdioServerTransport());
  console.error(`${APP_NAME} server is running on stdio`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`[${APP_NAME}] Fatal: ${message}`);
  process.exit(1);
});
