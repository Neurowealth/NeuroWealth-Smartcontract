import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { publicConfig } from './config';

/**
 * Supabase is optional infrastructure.
 *
 * When `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are not
 * both set, the dashboard runs in RPC-only mode and reads portfolio and
 * transaction data straight from Soroban (`src/lib/database.ts`).
 *
 * We therefore never construct a client from empty-string credentials:
 * `createClient('', '')` returns a client that *looks* fine and only fails
 * later, deep in a query, with an error that does not say "Supabase isn't
 * configured" — which makes a missing config indistinguishable from a broken
 * one. `getSupabase()` returns `null` in that case so callers can fall back
 * explicitly.
 *
 * Credentials come from `publicConfig`, the centralised typed accessor for
 * `NEXT_PUBLIC_*` values, so env reads stay in one place.
 */

interface CachedClient {
  url: string;
  anonKey: string;
  client: SupabaseClient;
}

let cached: CachedClient | null = null;

/**
 * `true` only when both the project URL and the anon key are present and
 * non-blank (`publicConfig` trims, so whitespace-only counts as missing).
 */
export function isSupabaseConfigured(): boolean {
  return Boolean(publicConfig.supabaseUrl && publicConfig.supabaseAnonKey);
}

/**
 * Returns the shared Supabase client, or `null` when Supabase is not
 * configured. Callers must handle `null` explicitly (typically by falling back
 * to Soroban RPC) instead of assuming the client always exists.
 *
 * The client is memoised per credentialed URL/key pair so repeated calls during
 * a render cycle do not open a new client each time.
 */
export function getSupabase(): SupabaseClient | null {
  const url = publicConfig.supabaseUrl;
  const anonKey = publicConfig.supabaseAnonKey;

  if (!url || !anonKey) {
    return null;
  }

  if (cached && cached.url === url && cached.anonKey === anonKey) {
    return cached.client;
  }

  const client = createClient(url, anonKey);
  cached = { url, anonKey, client };
  return client;
}
