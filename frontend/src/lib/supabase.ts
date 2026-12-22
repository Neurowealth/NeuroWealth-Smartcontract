import { createClient } from '@supabase/supabase-js';
import { publicConfig } from './config';

const supabaseUrl = publicConfig.supabaseUrl;
const supabaseAnonKey = publicConfig.supabaseAnonKey;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
