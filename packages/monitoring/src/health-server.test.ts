/**
 * Tests for the monitoring HTTP health, readiness, and metrics server (#1278)
 */

import http from "node:http";
import {
  createHealthServer,
  HealthStatusSource,
  MonitorStatus,
} from "./health-server";

interface JsonResponse {
  statusCode: number;
  contentType: string | undefined;
  body: Record<string, unknown>;
}

function sendRequest(
  port: number,
  path: string,
  method = "GET",
): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          raw += chunk;
        });
        res.on("end", () => {
          try {
            resolve({
              statusCode: res.statusCode ?? 0,
              contentType: res.headers["content-type"],
              body: JSON.parse(raw) as Record<string, unknown>,
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );

    req.on("error", reject);
    req.end();
  });
}

describe("createHealthServer", () => {
  let server: http.Server;
  let port: number;
  let currentStatus: MonitorStatus;

  const mockMonitor: HealthStatusSource = {
    getStatus: () => currentStatus,
  };

  beforeEach(async () => {
    currentStatus = {
      isConnected: true,
      lastMetrics: {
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
        insuranceFundBalance: 2500000000n,
      },
      activeAlerts: [],
      resolvedAlerts: [],
      uptime: 42.5,
      insuranceFundBalance: 2500000000n,
    };

    server = createHealthServer(mockMonitor);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected TCP server address");
    }
    port = address.port;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it("responds 200 with healthy payload on GET /health when connected", async () => {
    const res = await sendRequest(port, "/health");

    expect(res.statusCode).toBe(200);
    expect(res.contentType).toContain("application/json");
    expect(res.body).toEqual({
      status: "ok",
      isConnected: true,
      uptime: 42.5,
      activeAlerts: 0,
    });
  });

  it("responds 503 with degraded payload on GET /health when disconnected", async () => {
    currentStatus = {
      ...currentStatus,
      isConnected: false,
      activeAlerts: [
        {
          id: "rpc_err_1",
          type: "rpc_connectivity",
          severity: "critical",
          title: "RPC Connectivity Lost",
          message: "Cannot reach RPC endpoint",
          timestamp: 1700000000000,
        },
      ],
    };

    const res = await sendRequest(port, "/health");

    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({
      status: "degraded",
      isConnected: false,
      uptime: 42.5,
      activeAlerts: 1,
    });
  });

  it("ignores query parameters when matching GET /health", async () => {
    const res = await sendRequest(port, "/health?probe=docker");

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("responds 200 on GET /ready when connected and 503 when disconnected", async () => {
    const readyRes = await sendRequest(port, "/ready");
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.body).toEqual({ ready: true });

    currentStatus = { ...currentStatus, isConnected: false };

    const notReadyRes = await sendRequest(port, "/ready");
    expect(notReadyRes.statusCode).toBe(503);
    expect(notReadyRes.body).toEqual({ ready: false });
  });

  it("responds 200 on GET /metrics and serializes bigint fields as strings", async () => {
    const res = await sendRequest(port, "/metrics");

    expect(res.statusCode).toBe(200);
    expect(res.contentType).toContain("application/json");
    expect(res.body.isConnected).toBe(true);
    expect(res.body.insuranceFundBalance).toBe("2500000000");

    const lastMetrics = res.body.lastMetrics as Record<string, unknown>;
    expect(lastMetrics.tvl).toBe("100000000000");
    expect(lastMetrics.totalShares).toBe("50000000000");
    expect(lastMetrics.tvlCap).toBe("200000000000");
  });

  it("responds 404 for unknown paths and non-GET requests", async () => {
    const notFoundRes = await sendRequest(port, "/unknown");
    expect(notFoundRes.statusCode).toBe(404);
    expect(notFoundRes.body).toEqual({ error: "not_found" });

    const postRes = await sendRequest(port, "/health", "POST");
    expect(postRes.statusCode).toBe(404);
    expect(postRes.body).toEqual({ error: "not_found" });
  });
});
