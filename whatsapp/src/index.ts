// Must stay first: loads .env and rejects an insecure environment before any
// other module reads configuration at load time (#945).
import "./bootstrapEnv";
import express from "express";
import bodyParser from "body-parser";
import { handleWhatsAppWebhook } from "./webhook";
import { handleDeliveryStatusCallback } from "./statusWebhook";
import { verifyTwilioSignature } from "./twilioSignature";
import { purgeExpiredState } from "./stateManager";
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

// Sessions and OTPs live in Postgres now, so idle rows are swept instead of
// being capped in memory. Safe to run on every replica.
export function start(): void {
  const purgeTimer = setInterval(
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

  app.listen(PORT, () => {
    logger.info(
      { port: PORT, webhookPath: "/api/whatsapp/webhook" },
      "NeuroWealth WhatsApp Bot Handler listening",
    );
  });
}

export { app };

if (require.main === module) {
  start();
}
