import { Hono } from "hono";
import type { BackofficeAnalyticsOverview, MemberPlan, MemberStatus } from "@iclawagent/shared";
import { getSupabase } from "../env.js";

export const analyticsRouter = new Hono();

// ─── GET /analytics/overview — Today/month DAU, plan distribution ─────────────

analyticsRouter.get("/analytics/overview", async (c) => {
  const db = getSupabase();

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);

  const [
    totalResult,
    planResult,
    statusResult,
    todayActiveResult,
    monthActiveResult,
  ] = await Promise.all([
    db.from("members").select("*", { count: "exact", head: true }),

    db.from("members").select("plan"),

    db.from("members").select("status"),

    db
      .from("members")
      .select("*", { count: "exact", head: true })
      .gte("updated_at", todayStart.toISOString()),

    db
      .from("members")
      .select("*", { count: "exact", head: true })
      .gte("updated_at", monthStart.toISOString()),
  ]);

  const planDistribution: Record<MemberPlan, number> = {
    free_trial: 0,
    plus: 0,
    pro: 0,
  };
  for (const row of (planResult.data ?? []) as unknown as { plan: MemberPlan }[]) {
    planDistribution[row.plan] = (planDistribution[row.plan] ?? 0) + 1;
  }

  const statusDistribution: Record<MemberStatus, number> = {
    active: 0,
    disabled: 0,
  };
  for (const row of (statusResult.data ?? []) as unknown as { status: MemberStatus }[]) {
    statusDistribution[row.status] = (statusDistribution[row.status] ?? 0) + 1;
  }

  const resp: BackofficeAnalyticsOverview = {
    totalMembers: totalResult.count ?? 0,
    activeToday: todayActiveResult.count ?? 0,
    activeThisMonth: monthActiveResult.count ?? 0,
    planDistribution,
    statusDistribution,
  };

  return c.json(resp);
});
