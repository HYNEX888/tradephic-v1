import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  // This makes the error obvious instead of silently failing.
  console.error("Missing Supabase env vars. Check .env.local");
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
