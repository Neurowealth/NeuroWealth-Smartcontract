/**
 * Runnable entrypoint for the NeuroWealth vault monitor.
 *
 * Starts a VaultMonitor polling loop plus a small HTTP server exposing
 * /health, /ready and /metrics, and wires SIGINT/SIGTERM to a graceful
 * shutdown that stops the polling interval and closes the HTTP server.
 */

import pino from "pino";
import { VaultMonitor } from "./monitor";
import { loadMonitoringConfig, logMonitoringConfig } from "./config";
import { createHealthServer } from "./health-server";

const logger = pino();

const PORT = parseInt(process.env.PORT || "3000", 10);
const SHUTDOWN_TIMEOUT_MS = parseInt(
  process.env.SHUTDOWN_TIMEOUT_MS || "10000",
  10,
);

async function main(): Promise<void> {
  const config = loadMonitoringConfig();
  logMonitoringConfig(config, logger);

  if (!config.contractId) {
    logger.fatal("VAULT_CONTRACT_ID is not set; cannot start monitor");
    process.exit(1);
  }

  const monitor = new VaultMonitor(config);
  const server = createHealthServer(monitor);

  await monitor.start();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, () => resolve());
  });
  logger.info({ port: PORT }, "Monitor HTTP server listening");

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      logger.warn({ signal }, "Shutdown already in progress; ignoring signal");
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Shutting down monitor");

    const forceTimer = setTimeout(() => {
      logger.fatal("Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    try {
      await monitor.stop();
    } catch (error) {
      logger.error({ error }, "Error stopping monitor");
    }

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    logger.info("Monitor HTTP server closed");

    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

if (require.main === module) {
  main().catch((error) => {
    logger.fatal({ error }, "Monitor startup failed");
    process.exit(1);
  });
}
