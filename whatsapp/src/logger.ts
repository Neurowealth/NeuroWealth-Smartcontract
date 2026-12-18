import pino, { type Logger } from 'pino';

/**
 * Shared structured logger for the WhatsApp service.
 *
 * Every module (HTTP server, webhooks, DB pool, CLI scripts) logs through this
 * single pino instance so output is uniform JSON that production log pipelines
 * can ingest. Use `createLogger('<component>')` to tag records with the module
 * they came from instead of creating ad-hoc `pino()` instances or calling
 * `console.*` directly.
 *
 * The level defaults to `info` and can be overridden with LOG_LEVEL
 * (trace | debug | info | warn | error | fatal | silent).
 */
export const logger: Logger = pino({
  name: 'neurowealth-whatsapp',
  level: process.env.LOG_LEVEL !== undefined && process.env.LOG_LEVEL !== '' ? process.env.LOG_LEVEL : 'info',
});

export function createLogger(component: string): Logger {
  return logger.child({ component });
}
