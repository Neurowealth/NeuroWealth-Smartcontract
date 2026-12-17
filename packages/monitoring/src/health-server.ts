/**
 * HTTP server exposing liveness (/health), readiness (/ready), and status
 * metrics (/metrics) for the NeuroWealth vault monitoring daemon.
 */

import http from "node:http";
import type { Alert, HealthMetrics } from "./types";

export interface MonitorStatus {
  isConnected: boolean;
  lastMetrics: HealthMetrics | null;
  activeAlerts: Alert[];
  resolvedAlerts: Alert[];
  uptime: number;
  insuranceFundBalance?: number | bigint;
}

export interface HealthStatusSource {
  getStatus(): MonitorStatus;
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
 * Create an HTTP server that exposes:
 * - GET /health  -> 200 when connected, 503 when degraded
 * - GET /ready   -> 200 when connected, 503 otherwise
 * - GET /metrics -> 200 with the current monitor status snapshot
 */
export function createHealthServer(monitor: HealthStatusSource): http.Server {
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
