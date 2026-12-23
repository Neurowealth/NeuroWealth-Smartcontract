/**
 * Runnable entrypoint for the NeuroWealth vault monitor.
 *
 * Loads environment configuration, starts a VaultMonitor polling loop alongside
 * an HTTP server exposing /health, /ready, and /metrics, and wires SIGINT/SIGTERM
 * to a graceful shutdown that stops polling and closes the HTTP server.
 */

import http from "node:http";
import { config as loadDotenv } from "dotenv";
import pino from "pino";
import { VaultMonitor } from "./monitor";
import { loadMonitoringConfig, logMonitoringConfig } from "./config";
import { MonitoringConfig } from "./types";
import pino from "pino";
import { VaultMonitor } from "./monitor";
import { loadMonitoringConfig, logMonitoringConfig } from "./config";
import { createHealthServer } from "./health-server";

export const DEFAULT_PORT = 3000;
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;

export interface RuntimeOptions {
  port: number;
  shutdownTimeoutMs: number;
}

export interface RuntimeLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
  fatal(obj: Record<string, unknown>, msg: string): void;
}

export interface MonitorInstance {
  start(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): ReturnType<VaultMonitor["getStatus"]>;
}

export interface StartMonitorDependencies {
  env?: Record<string, string | undefined>;
  logger?: RuntimeLogger;
  createMonitor?: (config: MonitoringConfig) => MonitorInstance;
  registerSignals?: boolean;
  exit?: (code: number) => void;
}

export interface MonitorRuntime {
  monitor: MonitorInstance;
  server: http.Server;
  port: number;
  shutdown: (signal: string) => Promise<void>;
}

const defaultLogger = pino();

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

/**
 * Resolve validated HTTP port and shutdown timeout options from environment variables.
 */
export function resolveRuntimeOptions(
  env: Record<string, string | undefined> = process.env,
): RuntimeOptions {
  return {
    port: parsePort(env.PORT, DEFAULT_PORT),
    shutdownTimeoutMs: parsePositiveInteger(
      env.SHUTDOWN_TIMEOUT_MS,
      DEFAULT_SHUTDOWN_TIMEOUT_MS,
    ),
  };
}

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

/**
 * Create the HTTP health and metrics server backed by a VaultMonitor instance.
 */
export function createHttpServer(
  monitor: Pick<MonitorInstance, "getStatus">,
): http.Server {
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
      const { isConnected } = monitor.getStatus();
      sendJson(res, isConnected ? 200 : 503, { ready: isConnected });
      return;
    }

    if (req.method === "GET" && path === "/metrics") {
      sendJson(res, 200, monitor.getStatus());
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  });
}

/**
 * Start the monitoring polling loop, bind the HTTP server, and wire graceful shutdown.
 */
export async function startMonitorRuntime(
  deps: StartMonitorDependencies = {},
): Promise<MonitorRuntime> {
  const env = deps.env ?? process.env;
  const logger: RuntimeLogger = deps.logger ?? defaultLogger;
  const createMonitor =
    deps.createMonitor ?? ((config: MonitoringConfig) => new VaultMonitor(config));
  const registerSignals = deps.registerSignals ?? true;
  const exit = deps.exit;

  const config = loadMonitoringConfig(env);
async function main(): Promise<void> {
  const config = loadMonitoringConfig();
  logMonitoringConfig(config, logger);

  if (!config.contractId.trim()) {
    logger.fatal({}, "VAULT_CONTRACT_ID is not set; cannot start monitor");
    throw new Error("VAULT_CONTRACT_ID is not set; cannot start monitor");
  }

  const { port, shutdownTimeoutMs } = resolveRuntimeOptions(env);
  const monitor = createMonitor(config);
  const server = createHttpServer(monitor);

  await monitor.start();

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port);
    });
  } catch (error) {
    try {
      await monitor.stop();
    } catch (stopError) {
      logger.error(
        { error: stopError },
        "Error stopping monitor after HTTP server bind failure",
      );
    }
    throw error;
  }

  const address = server.address();
  const boundPort =
    typeof address === "object" && address !== null ? address.port : port;
  logger.info({ port: boundPort }, "Monitor HTTP server listening");

  let shutdownPromise: Promise<void> | null = null;

  const onSigterm = (): void => {
    void shutdown("SIGTERM");
  };
  const onSigint = (): void => {
    void shutdown("SIGINT");
  };
  const monitor = new VaultMonitor(config);
  const server = createHealthServer(monitor);

  await monitor.start();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, () => resolve());
  });
  logger.info({ port: PORT }, "Monitor HTTP server listening");

  const detachSignals = (): void => {
    if (registerSignals) {
      process.off("SIGTERM", onSigterm);
      process.off("SIGINT", onSigint);
    }
  };

  const shutdown = (signal: string): Promise<void> => {
    if (shutdownPromise) {
      logger.warn({ signal }, "Shutdown already in progress; ignoring signal");
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      logger.info({ signal }, "Shutting down monitor");

      const forceTimer = setTimeout(() => {
        logger.fatal({}, "Graceful shutdown timed out; forcing exit");
        exit?.(1);
      }, shutdownTimeoutMs);
      forceTimer.unref();

      try {
        try {
          await monitor.stop();
        } catch (error) {
          logger.error({ error }, "Error stopping monitor");
        }

        if (server.listening) {
          await new Promise<void>((resolve) => {
            server.close(() => resolve());
          });
          logger.info({}, "Monitor HTTP server closed");
        }
      } finally {
        clearTimeout(forceTimer);
        detachSignals();
      }

      exit?.(0);
    })();

    return shutdownPromise;
  };

  if (registerSignals) {
    process.on("SIGTERM", onSigterm);
    process.on("SIGINT", onSigint);
  }

  return {
    monitor,
    server,
    port: boundPort,
    shutdown,
  };
}

/**
 * CLI entrypoint executed when invoking `node dist/run.js` or `npm start`.
 */
export async function main(): Promise<MonitorRuntime> {
  loadDotenv();
  return startMonitorRuntime({
    exit: (code) => process.exit(code),
  });
}

if (require.main === module) {
  main().catch((error) => {
    defaultLogger.fatal({ error }, "Monitor startup failed");
    process.exit(1);
  });
}
