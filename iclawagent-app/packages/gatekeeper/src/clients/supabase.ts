import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@iclawagent/shared";
import { getEnvOrThrow } from "@iclawagent/shared";

let supabase: SupabaseClient<Database> | null = null;

export function getSupabase(): SupabaseClient<Database> {
  if (!supabase) {
    supabase = createClient<Database>(
      getEnvOrThrow("SUPABASE_URL"),
      getEnvOrThrow("SUPABASE_SERVICE_ROLE_KEY"),
    );
  }
  return supabase;
}
