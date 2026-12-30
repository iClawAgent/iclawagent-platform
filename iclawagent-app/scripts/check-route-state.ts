import { getSupabase } from "../packages/orchestrator/src/env.js";
import { getRedis } from "../packages/gatekeeper/src/clients/redis.js";
import { REDIS_KEYS } from "../packages/shared/src/config.js";

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: npx tsx check-route-state.ts <telegramUserId | botUsername | instanceId>");
    process.exit(1);
  }

  const db = getSupabase();
  const redis = getRedis();

  console.log(`--- Checking state for: ${target} ---`);

  // 1. Check Redis
  if (!isNaN(Number(target))) {
    const platformRoute = await redis.hgetall(`${REDIS_KEYS.routePlatform}${target}`);
    console.log("\n[Redis] Platform Route:", Object.keys(platformRoute).length ? platformRoute : "Not found");
  }
  const byobRoute = await redis.hgetall(`${REDIS_KEYS.routeByob}${target}`);
  if (Object.keys(byobRoute).length > 0) {
    console.log("\n[Redis] BYOB Route:", byobRoute);
  }

  // 2. Check DB Instances
  const { data: instance } = await db.from("instances").select("*").eq("id", target).maybeSingle();
  if (instance) {
    console.log("\n[DB] Instance:", instance);
    const { data: member } = await db.from("members").select("*").eq("id", instance.member_id).maybeSingle();
    console.log("\n[DB] Member:", member);
  } else {
    // Try finding member by telegram user id
    if (!isNaN(Number(target))) {
      const { data: member } = await db.from("members").select("*").eq("telegram_user_id", Number(target)).maybeSingle();
      if (member) {
        console.log("\n[DB] Member (by TG ID):", member);
        const { data: inst } = await db.from("instances").select("*").eq("member_id", member.id).maybeSingle();
        console.log("\n[DB] Instance:", inst);
      }
    }
  }
}

main().catch(console.error);
