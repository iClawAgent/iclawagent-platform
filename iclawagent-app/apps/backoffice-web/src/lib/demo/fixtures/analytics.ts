import type { BackofficeAnalyticsOverview } from "@iclawagent/shared";
import { demoMembers } from "./members";

const disabled = demoMembers.filter((m) => m.status === "disabled").length;

export const demoAnalytics: BackofficeAnalyticsOverview = {
  totalMembers: demoMembers.length,
  activeToday: 17,
  activeThisMonth: 23,
  // Required by the type; never rendered in demo mode.
  planDistribution: { free_trial: 0, plus: 0, pro: demoMembers.length },
  statusDistribution: { active: demoMembers.length - disabled, disabled },
};
