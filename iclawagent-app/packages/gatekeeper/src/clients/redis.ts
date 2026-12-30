import { Redis } from "@upstash/redis";
import { getEnvOrThrow } from "@iclawagent/shared";

let redis: Redis | null = null;

export function getRedis(): Redis {
  if (!redis) {
    redis = new Redis({
      url: getEnvOrThrow("UPSTASH_REDIS_REST_URL"),
      token: getEnvOrThrow("UPSTASH_REDIS_REST_TOKEN"),
    });
  }
  return redis;
}

export async function isRedisReady(): Promise<boolean> {
  try {
    await getRedis().ping();
    return true;
  } catch {
    return false;
  }
}
