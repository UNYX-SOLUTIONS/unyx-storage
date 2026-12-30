import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";

const config = loadConfig();
const app = await buildApp({ config });

function shutdown(signal: string): void {
  app.log.info({ signal }, "Shutdown signal received");

  void app
    .close()
    .then(() => {
      process.exit(0);
    })
    .catch((error: unknown) => {
      app.log.error({ err: error }, "Error while shutting down");
      process.exit(1);
    });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

try {
  await app.listen({ host: config.apiHost, port: config.apiPort });
  app.log.info(
    { host: config.apiHost, port: config.apiPort },
    "UNYX Storage API listening",
  );
} catch (error) {
  app.log.error({ err: error }, "Failed to start UNYX Storage API");
  process.exit(1);
}
