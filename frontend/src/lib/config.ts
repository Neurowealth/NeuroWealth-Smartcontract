/** Centralized, typed access to browser-exposed Next.js configuration. */
export type PublicLogLevel = "debug" | "info" | "warn" | "error" | "silent";
const LOG_LEVELS: readonly PublicLogLevel[] = ["debug", "info", "warn", "error", "silent"];

// Getters keep test-time environment stubbing observable while preserving direct
// process.env.NEXT_PUBLIC_* references for Next.js build-time inlining.
export const publicConfig = Object.freeze({
  get sorobanRpcUrl(): string { return process.env.NEXT_PUBLIC_SOROBAN_RPC_URL?.trim() ?? ""; },
  get networkPassphrase(): string { return process.env.NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE?.trim() ?? ""; },
  get vaultContractId(): string { return process.env.NEXT_PUBLIC_VAULT_CONTRACT_ID?.trim() ?? ""; },
  get supabaseUrl(): string { return process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? ""; },
  get supabaseAnonKey(): string { return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? ""; },
  get wsUrl(): string { return process.env.NEXT_PUBLIC_WS_URL?.trim() || "ws://localhost:3001"; },
  get observabilityUrl(): string { return process.env.NEXT_PUBLIC_OBSERVABILITY_URL?.trim() ?? ""; },
  get debugErrors(): boolean { return process.env.NEXT_PUBLIC_DEBUG_ERRORS === "true"; },
  get debugLogs(): boolean { return process.env.NEXT_PUBLIC_DEBUG_LOGS === "true"; },
  get useMocks(): boolean { return process.env.NEXT_PUBLIC_USE_MOCKS === "true"; },
  get e2eTests(): boolean { return process.env.NEXT_PUBLIC_E2E_TESTS === "true"; },
  get logLevel(): PublicLogLevel | undefined {
    const configured = process.env.NEXT_PUBLIC_LOG_LEVEL?.trim().toLowerCase();
    return LOG_LEVELS.includes(configured as PublicLogLevel) ? configured as PublicLogLevel : undefined;
  },
});

export function getRequiredPublicConfig() {
  const required = [["NEXT_PUBLIC_SOROBAN_RPC_URL", publicConfig.sorobanRpcUrl], ["NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE", publicConfig.networkPassphrase], ["NEXT_PUBLIC_VAULT_CONTRACT_ID", publicConfig.vaultContractId]] as const;
  const missing = required.filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) throw new Error(`Missing required frontend configuration: ${missing.join(", ")}. Set these variables in frontend/.env.local or in the deployment environment.`);
  return { sorobanRpcUrl: publicConfig.sorobanRpcUrl, networkPassphrase: publicConfig.networkPassphrase, vaultContractId: publicConfig.vaultContractId };
}
