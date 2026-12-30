"use client";

export const runtime = "edge";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import type {
  AuditCategory,
  AuditLogListItemDto,
  AuditOutcome,
  PortalAuditListQuery,
} from "@iclawagent/shared";
import {
  AuditFilterBar,
  EMPTY_AUDIT_FILTERS,
  type AuditFilterState,
} from "@/components/audit/audit-filter-bar";
import { AuditLogTable } from "@/components/audit/audit-log-table";

function toQuery(filters: AuditFilterState): PortalAuditListQuery {
  return {
    memberId: filters.memberId || undefined,
    requestId: filters.requestId || undefined,
    targetType: filters.targetType || undefined,
    targetId: filters.targetId || undefined,
    action: filters.action || undefined,
    category: (filters.category || undefined) as AuditCategory | undefined,
    outcome: (filters.outcome || undefined) as AuditOutcome | undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
  };
}

/** The demo opens on a bounded range so the page shows events without a search. */
const INITIAL_FILTERS: AuditFilterState = DEMO_MODE
  ? { ...EMPTY_AUDIT_FILTERS, from: "2026-06-01T00:00:00.000Z", to: "2026-08-31T00:00:00.000Z" }
  : EMPTY_AUDIT_FILTERS;

/** Client-side mirror of the API's §8.2 mandatory-filter rule. */
function hasMandatoryFilter(filters: AuditFilterState): boolean {
  return Boolean(
    filters.memberId ||
      filters.requestId ||
      (filters.targetType && filters.targetId) ||
      (filters.from && filters.to),
  );
}

export default function PortalAuditSearchPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [filters, setFilters] = useState<AuditFilterState>(INITIAL_FILTERS);
  const [items, setItems] = useState<AuditLogListItemDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (activeFilters: AuditFilterState, cursor: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.auditLogs.portal({
          ...toQuery(activeFilters),
          cursor: cursor ?? undefined,
        });
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.pageInfo.nextCursor);
        setHasMore(page.pageInfo.hasMore);
        setSearched(true);
      } catch (err) {
        console.error("Portal audit search failed:", err);
        setError("Search failed. Check the filters and try again.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (DEMO_MODE) void load(INITIAL_FILTERS, null);
  }, [load]);

  if (adminLoading || !admin) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/audit">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Portal Audit Search</h1>
          <p className="text-sm text-muted-foreground">
            Member self-service actions (Portal domain) — requires an explicit filter
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Filters</CardTitle>
          <CardDescription>
            Provide at least a member ID, request ID, target type + ID, or a bounded
            from/to time range.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AuditFilterBar
            value={filters}
            onChange={setFilters}
            onSearch={() => void load(filters, null)}
            mode="portal"
            disabled={loading}
            searchDisabled={!hasMandatoryFilter(filters)}
          />
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {searched ? (
        <AuditLogTable
          items={items}
          defaultDomain="portal"
          loading={loading}
          hasMore={hasMore}
          onLoadMore={() => void load(filters, nextCursor)}
          emptyText="No portal audit events match these filters."
        />
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Enter a filter and search to view portal audit events.
        </p>
      )}
    </div>
  );
}
