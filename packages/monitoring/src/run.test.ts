/**
 * Tests for the runnable monitoring service entrypoint (src/run.ts)
 */

import http from "node:http";
import {
  DEFAULT_PORT,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  MonitorInstance,
  MonitorRuntime,
  RuntimeLogger,
  createHttpServer,
  resolveRuntimeOptions,
  startMonitorRuntime,
} from "./run";
import { HealthMetrics, MonitoringConfig } from "./types";

jest.mock("pino", () => {
  return jest.fn(() => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
  }));
});

interface HttpJsonResponse {
  statusCode: number;
  body: Record<string, unknown>;
}

function requestJson(
  port: number,
  path: string,
  method = "GET",
): Promise<HttpJsonResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { Connection: "close" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({
            statusCode: res.statusCode ?? 0,
            body: JSON.parse(raw) as Record<string, unknown>,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function createMockLogger(): RuntimeLogger & {
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
  fatal: jest.Mock;
} {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
  };
}

function createSampleMetrics(): HealthMetrics {
  return {
    timestamp: 1700000000000,
    ledgerSequence: 12345,
    tvl: 100000000000n,
    totalShares: 50000000000n,
    totalDeposits: 80000000000n,
    isPaused: false,
    currentProtocol: "blend",
    owner: "GOWNER_ADDRESS",
    agent: "GAGENT_ADDRESS",
    sharePrice: 2.0,
    tvlCap: 200000000000n,
    userDepositCap: 5000000000n,
    insuranceFundBalance: 25000000000n,
  };
}

function createMockMonitor(isConnected = true): MonitorInstance & {
  start: jest.Mock<Promise<void>, []>;
  stop: jest.Mock<Promise<void>, []>;
  getStatus: jest.Mock<ReturnType<MonitorInstance["getStatus"]>, []>;
} {
  const sampleMetrics = createSampleMetrics();
  return {
    start: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    stop: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    getStatus: jest.fn<ReturnType<MonitorInstance["getStatus"]>, []>().mockReturnValue({
      isConnected,
      lastMetrics: isConnected ? sampleMetrics : null,
      activeAlerts: [],
      resolvedAlerts: [],
      uptime: 42,
      insuranceFundBalance: isConnected ? sampleMetrics.insuranceFundBalance : undefined,
    }),
  };
}

describe("resolveRuntimeOptions", () => {
  it("returns default port and shutdown timeout when env vars are absent", () => {
    expect(resolveRuntimeOptions({})).toEqual({
      port: DEFAULT_PORT,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
    });
  });

  it("parses valid PORT and SHUTDOWN_TIMEOUT_MS values", () => {
    expect(
      resolveRuntimeOptions({
        PORT: "4100",
        SHUTDOWN_TIMEOUT_MS: "15000",
      }),
    ).toEqual({
      port: 4100,
      shutdownTimeoutMs: 15000,
    });
  });

  it("allows PORT=0 for ephemeral port binding", () => {
    expect(resolveRuntimeOptions({ PORT: "0" }).port).toBe(0);
  });

  it("falls back to defaults for invalid or out-of-range values", () => {
    expect(
      resolveRuntimeOptions({
        PORT: "not-a-port",
        SHUTDOWN_TIMEOUT_MS: "-500",
      }),
    ).toEqual({
      port: DEFAULT_PORT,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
    });

    expect(
      resolveRuntimeOptions({
        PORT: "70000",
        SHUTDOWN_TIMEOUT_MS: "0",
      }),
    ).toEqual({
      port: DEFAULT_PORT,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
    });
  });
});

describe("createHttpServer", () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server && server.listening) {
      await new Promise<void>((resolve) => {
        server?.close(() => resolve());
      });
    }
    server = null;
  });

  async function listenOnEphemeralPort(s: http.Server): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = s.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Expected TCP server address");
    }
    return addr.port;
  }

  it("serves 200 on /health, /ready, and serialized bigint fields on /metrics when connected", async () => {
    const monitor = createMockMonitor(true);
    server = createHttpServer(monitor);
    const port = await listenOnEphemeralPort(server);

    const health = await requestJson(port, "/health");
    expect(health.statusCode).toBe(200);
    expect(health.body).toEqual({
      status: "ok",
      isConnected: true,
      uptime: 42,
      activeAlerts: 0,
    });

    const ready = await requestJson(port, "/ready");
    expect(ready.statusCode).toBe(200);
    expect(ready.body).toEqual({ ready: true });

    const metrics = await requestJson(port, "/metrics");
    expect(metrics.statusCode).toBe(200);
    expect(metrics.body.isConnected).toBe(true);
    expect(metrics.body.insuranceFundBalance).toBe("25000000000");
    expect((metrics.body.lastMetrics as Record<string, unknown>).tvl).toBe("100000000000");
  });

  it("serves 503 on /health and /ready when monitor is disconnected", async () => {
    const monitor = createMockMonitor(false);
    server = createHttpServer(monitor);
    const port = await listenOnEphemeralPort(server);

    const health = await requestJson(port, "/health");
    expect(health.statusCode).toBe(503);
    expect(health.body.status).toBe("degraded");
    expect(health.body.isConnected).toBe(false);

    const ready = await requestJson(port, "/ready");
    expect(ready.statusCode).toBe(503);
    expect(ready.body).toEqual({ ready: false });
  });

  it("returns 404 for unknown routes or unsupported methods", async () => {
    const monitor = createMockMonitor(true);
    server = createHttpServer(monitor);
    const port = await listenOnEphemeralPort(server);

    const missing = await requestJson(port, "/unknown");
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toEqual({ error: "not_found" });

    const wrongMethod = await requestJson(port, "/health", "POST");
    expect(wrongMethod.statusCode).toBe(404);
    expect(wrongMethod.body).toEqual({ error: "not_found" });
  });
});

describe("startMonitorRuntime", () => {
  let activeRuntime: MonitorRuntime | null = null;

  afterEach(async () => {
    if (activeRuntime) {
      await activeRuntime.shutdown("TEST_CLEANUP");
      activeRuntime = null;
    }
  });

  it("fails fast when VAULT_CONTRACT_ID is missing", async () => {
    const logger = createMockLogger();
    const createMonitor = jest.fn();

    await expect(
      startMonitorRuntime({
        env: { PORT: "0" },
        logger,
        createMonitor,
        registerSignals: false,
      }),
    ).rejects.toThrow("VAULT_CONTRACT_ID is not set");

    expect(createMonitor).not.toHaveBeenCalled();
    expect(logger.fatal).toHaveBeenCalled();
  });

  it("starts monitor polling, exposes /health, and shuts down gracefully", async () => {
    const logger = createMockLogger();
    const monitor = createMockMonitor(true);
    const exit = jest.fn();
    let receivedConfig: MonitoringConfig | undefined;

    const runtime = await startMonitorRuntime({
      env: {
        VAULT_CONTRACT_ID: "CTESTCONTRACT123",
        PORT: "0",
        POLL_INTERVAL_SECONDS: "15",
      },
      logger,
      createMonitor: (config) => {
        receivedConfig = config;
        return monitor;
      },
      registerSignals: false,
      exit,
    });
    activeRuntime = runtime;

    expect(receivedConfig?.contractId).toBe("CTESTCONTRACT123");
    expect(receivedConfig?.pollIntervalSeconds).toBe(15);
    expect(monitor.start).toHaveBeenCalledTimes(1);
    expect(runtime.server.listening).toBe(true);
    expect(runtime.port).toBeGreaterThan(0);

    const health = await requestJson(runtime.port, "/health");
    expect(health.statusCode).toBe(200);
    expect(health.body.status).toBe("ok");

    await runtime.shutdown("SIGTERM");
    activeRuntime = null;

    expect(monitor.stop).toHaveBeenCalledTimes(1);
    expect(runtime.server.listening).toBe(false);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("handles duplicate shutdown signals idempotently", async () => {
    const logger = createMockLogger();
    const monitor = createMockMonitor(true);
    const exit = jest.fn();

    let resolveStop: (() => void) | undefined;
    monitor.stop.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        }),
    );

    const runtime = await startMonitorRuntime({
      env: { VAULT_CONTRACT_ID: "CTESTCONTRACT123", PORT: "0" },
      logger,
      createMonitor: () => monitor,
      registerSignals: false,
      exit,
    });
    activeRuntime = runtime;

    const first = runtime.shutdown("SIGTERM");
    const second = runtime.shutdown("SIGINT");

    expect(logger.warn).toHaveBeenCalledWith(
      { signal: "SIGINT" },
      "Shutdown already in progress; ignoring signal",
    );

    resolveStop?.();
    await Promise.all([first, second]);
    activeRuntime = null;

    expect(monitor.stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("still closes the HTTP server if monitor.stop throws during shutdown", async () => {
    const logger = createMockLogger();
    const monitor = createMockMonitor(true);
    const exit = jest.fn();
    monitor.stop.mockRejectedValue(new Error("stop failed"));

    const runtime = await startMonitorRuntime({
      env: { VAULT_CONTRACT_ID: "CTESTCONTRACT123", PORT: "0" },
      logger,
      createMonitor: () => monitor,
      registerSignals: false,
      exit,
    });
    activeRuntime = runtime;

    await runtime.shutdown("SIGINT");
    activeRuntime = null;

    expect(logger.error).toHaveBeenCalled();
    expect(runtime.server.listening).toBe(false);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("stops the monitor if the HTTP server fails to bind", async () => {
    const blocker = http.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, () => resolve()));
    const blockerAddr = blocker.address();
    if (!blockerAddr || typeof blockerAddr === "string") {
      blocker.close();
      throw new Error("Expected numeric port");
    }

    const logger = createMockLogger();
    const monitor = createMockMonitor(true);

    try {
      await expect(
        startMonitorRuntime({
          env: {
            VAULT_CONTRACT_ID: "CTESTCONTRACT123",
            PORT: String(blockerAddr.port),
          },
          logger,
          createMonitor: () => monitor,
          registerSignals: false,
        }),
      ).rejects.toThrow();

      expect(monitor.start).toHaveBeenCalledTimes(1);
      expect(monitor.stop).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it("registers and cleans up SIGINT and SIGTERM listeners when registerSignals is enabled", async () => {
    const logger = createMockLogger();
    const monitor = createMockMonitor(true);
    const sigtermBefore = process.listenerCount("SIGTERM");
    const sigintBefore = process.listenerCount("SIGINT");

    const runtime = await startMonitorRuntime({
      env: { VAULT_CONTRACT_ID: "CTESTCONTRACT123", PORT: "0" },
      logger,
      createMonitor: () => monitor,
      registerSignals: true,
    });
    activeRuntime = runtime;

    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore + 1);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore + 1);

    await runtime.shutdown("SIGTERM");
    activeRuntime = null;

    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
  });
});
