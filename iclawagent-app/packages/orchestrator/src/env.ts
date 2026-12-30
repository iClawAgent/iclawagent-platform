import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";
import { getEnvOrThrow } from "@iclawagent/shared";

let _supabase: SupabaseClient | undefined;
let _redis: Redis | undefined;

/**
 * Supabase client with service_role key (bypasses RLS).
 * We intentionally omit the Database generic here because supabase-js v2.99's
 * type inference chain is incompatible with our Database type. Instead, service
 * modules apply explicit TS types to query results.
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

export function getEnv(key: string, fallback?: string): string {
  const value = process.env[key];
  if (value !== undefined && value !== "") return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable: ${key}`);
}
