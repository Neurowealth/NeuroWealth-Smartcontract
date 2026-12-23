import { createClient } from '@supabase/supabase-js';
import { publicConfig } from './config';

const supabaseUrl = publicConfig.supabaseUrl;
const supabaseAnonKey = publicConfig.supabaseAnonKey;

// Only construct the client when both required env vars are present and non-empty.
// Exporting null lets callers (database.ts) fall back gracefully rather than
// crashing at import time with "supabaseUrl is required".
export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;
