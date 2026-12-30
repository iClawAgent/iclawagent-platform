import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";
import { getEnvOrThrow } from "@iclawagent/shared";

let _supabase: SupabaseClient | undefined;
let _redis: Redis | undefined;

/**
 * Service-role Supabase client (bypasses RLS).
 * Explicit TS types are applied to query results in route handlers.
 */
export function getSupabase(): SupabaseClient {
  if (!_supabase) {
    _supabase = createClient(
      getEnvOrThrow("SUPABASE_URL"),
      getEnvOrThrow("SUPABASE_SERVICE_ROLE_KEY"),
    );
  }
  return _supabase;
}

export function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis({
      url: getEnvOrThrow("UPSTASH_REDIS_REST_URL"),
      token: getEnvOrThrow("UPSTASH_REDIS_REST_TOKEN"),
    });
  }
  return _redis;
}
