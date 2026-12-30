"use client";

import { useEffect, useState } from "react";
import { Users, Activity, Server, BarChart3 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import { planLabel } from "@/lib/utils";
import type {
  BackofficeAnalyticsOverview,
  OrchestratorInstanceResponse,
} from "@iclawagent/shared";

export default function DashboardPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [analytics, setAnalytics] =
    useState<BackofficeAnalyticsOverview | null>(null);
  const [instances, setInstances] = useState<
    OrchestratorInstanceResponse[] | null
  >(null);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!admin) return;
    Promise.all([api.analytics.overview(), api.instances.list()])
      .then(([a, i]) => {
        setAnalytics(a);
        setInstances(i);
      })
      .catch(console.error)
      .finally(() => setLoadingData(false));
  }, [admin]);

  if (adminLoading || loadingData) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const runningCount =
    instances?.filter((i) => i.status === "running").length ?? 0;
  const totalInstances = instances?.length ?? 0;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground">System overview at a glance.</p>
      </div>

      {/* Stat Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total Members"
          value={analytics?.totalMembers ?? 0}
          icon={<Users className="h-4 w-4 text-muted-foreground" />}
        />
        <StatCard
          title="Active Today (DAU)"
          value={analytics?.activeToday ?? 0}
          icon={<Activity className="h-4 w-4 text-muted-foreground" />}
        />
        <StatCard
          title="Running Instances"
          value={`${runningCount} / ${totalInstances}`}
          icon={<Server className="h-4 w-4 text-muted-foreground" />}
        />
        <StatCard
          title="Monthly Active"
          value={analytics?.activeThisMonth ?? 0}
          icon={<BarChart3 className="h-4 w-4 text-muted-foreground" />}
        />
      </div>

      {/* Plan Distribution */}
      {!DEMO_MODE && analytics?.planDistribution && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Plan Distribution</CardTitle>
            <CardDescription>Member count by subscription plan</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {Object.entries(analytics.planDistribution).map(
                ([plan, count]) => {
                  const total = analytics.totalMembers || 1;
                  const pct = Math.round((count / total) * 100);
                  return (
                    <div key={plan} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="flex items-center gap-2">
                          <Badge variant="outline">{planLabel(plan)}</Badge>
                        </span>
                        <span className="text-muted-foreground">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-secondary">
                        <div
                          className="h-2 rounded-full bg-primary transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                },
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Status Distribution */}
      {analytics?.statusDistribution && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Member Status</CardTitle>
            <CardDescription>Account status breakdown</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-4">
              {Object.entries(analytics.statusDistribution).map(
                ([status, count]) => (
                  <div
                    key={status}
                    className="flex items-center gap-2 rounded-lg border p-3"
                  >
                    <Badge
                      variant={status === "active" ? "success" : "destructive"}
                    >
                      {status}
                    </Badge>
                    <span className="text-lg font-semibold">{count}</span>
                  </div>
                ),
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function StatCard({
  title,
  value,
  icon,
}: {
  title: string;
  value: string | number;
  icon: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
      </CardContent>
    </Card>
  );
}
