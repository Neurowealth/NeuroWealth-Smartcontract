// Must stay first: loads .env and rejects an insecure environment before any
// other module reads configuration at load time (#945).
import "./bootstrapEnv";
import express from "express";
import bodyParser from "body-parser";
import { handleWhatsAppWebhook } from "./webhook";
import { handleDeliveryStatusCallback } from "./statusWebhook";
import { verifyTwilioSignature } from "./twilioSignature";
import { purgeExpiredState } from "./stateManager";
import { closePool } from "./db";
import { createLogger } from "./logger";

const logger = createLogger("server");

const app = express();
const PORT =
  process.env.PORT === undefined || process.env.PORT === ""
    ? 3000
    : process.env.PORT;

// Twilio webhook callbacks are small application/x-www-form-urlencoded
// posts (a handful of fields, well under 1kb); 16kb is generous headroom
// while keeping the payload/DoS surface tight. Oversized bodies get a 413.
const WEBHOOK_BODY_LIMIT = "16kb";

app.use(bodyParser.urlencoded({ extended: false, limit: WEBHOOK_BODY_LIMIT }));
app.use(bodyParser.json({ limit: WEBHOOK_BODY_LIMIT }));

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "NeuroWealth WhatsApp Bot Handler" });
});

// WhatsApp Twilio Webhook route
// Only requests signed by Twilio (X-Twilio-Signature) reach the handler.
app.post(
  "/api/whatsapp/webhook",
  verifyTwilioSignature(),
  (req, res, next) => {
    handleWhatsAppWebhook(req, res).catch(next);
  },
);

// Twilio delivery-status callback for outbound WhatsApp messages
// (queued/sent/delivered/failed/undelivered). Signature validation is
// mandatory here too, before any status is ever persisted.
app.post(
  "/api/whatsapp/status",
  verifyTwilioSignature({
    authToken: process.env.TWILIO_AUTH_TOKEN,
    webhookUrl: process.env.TWILIO_STATUS_CALLBACK_URL,
    skipValidation: process.env.TWILIO_SKIP_SIGNATURE_VALIDATION === "true",
    nodeEnv: process.env.NODE_ENV,
  }),
  (req, res, next) => {
    handleDeliveryStatusCallback(req, res).catch(next);
  },
);

// How long to wait for in-flight requests to finish before force-closing
// remaining sockets during shutdown.
const SHUTDOWN_TIMEOUT_MS = 10 * 1000;

let server: ReturnType<typeof app.listen> | undefined;
let purgeTimer: NodeJS.Timeout | undefined;
let shuttingDown = false;

// Sessions and OTPs live in Postgres now, so idle rows are swept instead of
// being capped in memory. Safe to run on every replica.
export function start(): void {
  purgeTimer = setInterval(
    () => {
      purgeExpiredState().catch((error: unknown) => {
        logger.error(
          { err: error instanceof Error ? error.message : String(error) },
          "Failed to purge expired WhatsApp state",
        );
      });
    },
    10 * 60 * 1000,
  );
  purgeTimer.unref();

  server = app.listen(PORT, () => {
    logger.info(
      { port: PORT, webhookPath: "/api/whatsapp/webhook" },
      "NeuroWealth WhatsApp Bot Handler listening",
    );
  });
}

// Idempotent graceful shutdown: stops accepting new connections, waits for
// in-flight requests (bounded by SHUTDOWN_TIMEOUT_MS), then closes the DB pool.
export async function shutdown(signal?: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  logger.info({ signal }, "Shutting down WhatsApp Bot Handler");

  if (purgeTimer !== undefined) {
    clearInterval(purgeTimer);
    purgeTimer = undefined;
  }

  try {
    if (server !== undefined) {
      const currentServer = server;
      server = undefined;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          logger.warn(
            { timeoutMs: SHUTDOWN_TIMEOUT_MS },
            "Shutdown timed out; force-closing remaining connections",
          );
          // Force-close any sockets still open so the process can exit.
          if (typeof currentServer.closeAllConnections === "function") {
            currentServer.closeAllConnections();
          }
          resolve();
        }, SHUTDOWN_TIMEOUT_MS);
        timer.unref();

        currentServer.close((err) => {
          clearTimeout(timer);
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }

    await closePool();
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : String(error) },
      "Error during graceful shutdown",
    );
    throw error;
  }

  logger.info("WhatsApp Bot Handler shut down cleanly");
}

function registerShutdownHandlers(): void {
  const handleSignal = (signal: NodeJS.Signals) => {
    shutdown(signal)
      .then(() => {
        process.exit(0);
      })
      .catch(() => {
        process.exit(1);
      });
  };

  process.once("SIGTERM", () => handleSignal("SIGTERM"));
  process.once("SIGINT", () => handleSignal("SIGINT"));
}

export { app };

if (require.main === module) {
  start();
  registerShutdownHandlers();
}
