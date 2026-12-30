"use client";

export const runtime = "edge";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import type {
  AuditCategory,
  AuditLogListItemDto,
  AuditOutcome,
  BackofficeAuditListQuery,
} from "@iclawagent/shared";
import {
  AuditFilterBar,
  EMPTY_AUDIT_FILTERS,
  type AuditFilterState,
} from "@/components/audit/audit-filter-bar";
import { AuditLogTable } from "@/components/audit/audit-log-table";

function toQuery(filters: AuditFilterState): BackofficeAuditListQuery {
  return {
    memberId: filters.memberId || undefined,
    actorEmail: filters.actorEmail || undefined,
    action: filters.action || undefined,
    category: (filters.category || undefined) as AuditCategory | undefined,
    outcome: (filters.outcome || undefined) as AuditOutcome | undefined,
    requestId: filters.requestId || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
  };
}

export default function OperationsAuditPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [filters, setFilters] = useState<AuditFilterState>(EMPTY_AUDIT_FILTERS);
  const [items, setItems] = useState<AuditLogListItemDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (activeFilters: AuditFilterState, cursor: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.auditLogs.backoffice({
          ...toQuery(activeFilters),
          cursor: cursor ?? undefined,
        });
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.pageInfo.nextCursor);
        setHasMore(page.pageInfo.hasMore);
      } catch (err) {
        console.error("Operations audit load failed:", err);
        setError("Failed to load audit events.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!admin) return;
    void load(EMPTY_AUDIT_FILTERS, null);
  }, [admin, load]);

  if (adminLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Operations Audit</h1>
          <p className="text-sm text-muted-foreground">
            Admin actions and denied-access security events (Backoffice domain)
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link href="/audit/portal">Portal audit search</Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Filters</CardTitle>
          <CardDescription>All filters are optional on this list</CardDescription>
        </CardHeader>
        <CardContent>
          <AuditFilterBar
            value={filters}
            onChange={setFilters}
            onSearch={() => void load(filters, null)}
            mode="backoffice"
            disabled={loading}
          />
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <AuditLogTable
        items={items}
        defaultDomain="backoffice"
        loading={loading}
        hasMore={hasMore}
        onLoadMore={() => void load(filters, nextCursor)}
      />
    </div>
  );
}
