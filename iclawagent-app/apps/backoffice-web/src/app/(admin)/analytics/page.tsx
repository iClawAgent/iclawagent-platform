"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Users, Activity, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import { planLabel } from "@/lib/utils";
import type { BackofficeAnalyticsOverview } from "@iclawagent/shared";

export default function AnalyticsPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [data, setData] = useState<BackofficeAnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);

  async function fetchData() {
    setLoading(true);
    try {
      const res = await api.analytics.overview();
      setData(res);
    } catch (err) {
      console.error("Failed to load analytics:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (admin) fetchData();
  }, [admin]); // eslint-disable-line react-hooks/exhaustive-deps

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Failed to load analytics.</div>
      </div>
    );
  }

  const maxPlanCount = Math.max(
    ...Object.values(data.planDistribution),
    1,
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
          <p className="text-muted-foreground">
            Usage statistics and member distribution.
          </p>
        </div>
        <Button variant="outline" onClick={fetchData} className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {/* Key Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Total Members
            </CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{data.totalMembers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Daily Active Users
            </CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{data.activeToday}</div>
            <p className="text-xs text-muted-foreground">
              {data.totalMembers > 0
                ? `${Math.round((data.activeToday / data.totalMembers) * 100)}% of total`
                : "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Monthly Active Users
            </CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{data.activeThisMonth}</div>
            <p className="text-xs text-muted-foreground">
              {data.totalMembers > 0
                ? `${Math.round((data.activeThisMonth / data.totalMembers) * 100)}% of total`
                : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Plan Distribution Chart */}
      {!DEMO_MODE && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Plan Distribution</CardTitle>
            <CardDescription>
              Number of members per subscription plan
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {Object.entries(data.planDistribution).map(([plan, count]) => {
                const pct =
                  data.totalMembers > 0
                    ? Math.round((count / data.totalMembers) * 100)
                    : 0;
                const barWidth = Math.round((count / maxPlanCount) * 100);
                return (
                  <div key={plan} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="min-w-[4rem] justify-center">
                          {planLabel(plan)}
                        </Badge>
                        <span className="text-sm font-medium">{count}</span>
                      </div>
                      <span className="text-sm text-muted-foreground">
                        {pct}%
                      </span>
                    </div>
                    <div className="h-3 rounded-full bg-secondary">
                      <div
                        className="h-3 rounded-full bg-primary transition-all duration-500"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Status Distribution */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Status Distribution</CardTitle>
          <CardDescription>Member account status breakdown</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(data.statusDistribution).map(
              ([status, count]) => {
                const pct =
                  data.totalMembers > 0
                    ? Math.round((count / data.totalMembers) * 100)
                    : 0;
                return (
                  <div
                    key={status}
                    className="flex flex-col items-center rounded-lg border p-4"
                  >
                    <Badge
                      variant={
                        status === "active" ? "success" : "destructive"
                      }
                      className="mb-2"
                    >
                      {status}
                    </Badge>
                    <span className="text-2xl font-bold">{count}</span>
                    <span className="text-xs text-muted-foreground">
                      {pct}%
                    </span>
                  </div>
                );
              },
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
