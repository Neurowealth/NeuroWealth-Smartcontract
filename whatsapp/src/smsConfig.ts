/**
 * Resolves the canonical outbound SMS sender phone number from environment
 * configuration (`TWILIO_SMS_FROM`), falling back to the legacy
 * `TWILIO_SMS_FROM_NUMBER` variable only when the canonical name is unset.
 */
export function resolveSmsSenderNumber(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const canonical = env.TWILIO_SMS_FROM;
  if (canonical !== undefined && canonical !== '') {
    return canonical;
  }

  const legacyFallback = env.TWILIO_SMS_FROM_NUMBER;
  if (legacyFallback !== undefined && legacyFallback !== '') {
    return legacyFallback;
  }

  return undefined;
}
