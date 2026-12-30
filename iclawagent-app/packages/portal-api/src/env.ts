import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";
import { getEnvOrThrow } from "@iclawagent/shared";

let _supabase: SupabaseClient | undefined;
let _supabasePublic: SupabaseClient | undefined;
let _redis: Redis | undefined;

/**
 * Service-role Supabase client (bypasses RLS).
 * Used for server-side queries where the caller is already authenticated.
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

/**
 * Public anon-key Supabase client for JWT verification via GoTrueClient.
 * Falls back to service-role client if SUPABASE_ANON_KEY is not set.
 */
export function getSupabasePublic(): SupabaseClient {
  if (!_supabasePublic) {
    const anonKey = process.env.SUPABASE_ANON_KEY;
    _supabasePublic = createClient(
      getEnvOrThrow("SUPABASE_URL"),
      anonKey ?? getEnvOrThrow("SUPABASE_SERVICE_ROLE_KEY"),
    );
  }
  return _supabasePublic;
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
