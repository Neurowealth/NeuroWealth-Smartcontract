/**
 * Runnable entrypoint for the NeuroWealth vault monitor.
 *
 * Starts a VaultMonitor polling loop plus a small HTTP server exposing
 * /health, /ready and /metrics, and wires SIGINT/SIGTERM to a graceful
 * shutdown that stops the polling interval and closes the HTTP server.
 */

import http from "node:http";
import pino from "pino";
import { VaultMonitor } from "./monitor";
import { loadMonitoringConfig, logMonitoringConfig } from "./config";

const logger = pino();

const PORT = parseInt(process.env.PORT || "3000", 10);
const SHUTDOWN_TIMEOUT_MS = parseInt(
  process.env.SHUTDOWN_TIMEOUT_MS || "10000",
  10,
);

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body, jsonReplacer);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(payload);
}

function createHttpServer(monitor: VaultMonitor): http.Server {
  return http.createServer((req, res) => {
    const path = req.url?.split("?")[0];

    if (req.method === "GET" && path === "/health") {
      const status = monitor.getStatus();
      sendJson(res, status.isConnected ? 200 : 503, {
        status: status.isConnected ? "ok" : "degraded",
        isConnected: status.isConnected,
        uptime: status.uptime,
        activeAlerts: status.activeAlerts.length,
      });
      return;
    }

    if (req.method === "GET" && path === "/ready") {
      sendJson(
        res,
        monitor.getStatus().isConnected ? 200 : 503,
        { ready: monitor.getStatus().isConnected },
      );
      return;
    }

    if (req.method === "GET" && path === "/metrics") {
      sendJson(res, 200, monitor.getStatus());
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  });
}

async function main(): Promise<void> {
  const config = loadMonitoringConfig();
  logMonitoringConfig(config, logger);

  if (!config.contractId) {
    logger.fatal("VAULT_CONTRACT_ID is not set; cannot start monitor");
    process.exit(1);
  }

  const monitor = new VaultMonitor(config);
  const server = createHttpServer(monitor);

  await monitor.start();
  logger.info({ port: PORT }, "Monitor HTTP server listening");

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, () => resolve());
  });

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
