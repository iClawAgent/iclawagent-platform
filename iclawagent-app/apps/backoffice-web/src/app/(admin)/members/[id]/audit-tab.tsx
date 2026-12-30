"use client";

import { useCallback, useEffect, useState } from "react";
import type { MergedAuditLogItemDto } from "@iclawagent/shared";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api } from "@/lib/api";
import { AuditLogTable } from "@/components/audit/audit-log-table";

/**
 * Member-detail Audit tab: the merged Portal+Backoffice support timeline
 * (GET /audit-logs/members/:memberId). Extracted from page.tsx to keep the
 * page under the 400-line limit. supabase_user denial events carry no
 * target_member_id and are intentionally absent here — they live on the
 * Operations audit list.
 */
export function MemberAuditTab({ memberId }: { memberId: string }) {
  const [items, setItems] = useState<MergedAuditLogItemDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.auditLogs.memberTimeline(memberId, {
          cursor: cursor ?? undefined,
        });
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.pageInfo.nextCursor);
        setHasMore(page.pageInfo.hasMore);
      } catch (err) {
        console.error("Member audit timeline load failed:", err);
        setError("Failed to load the audit timeline.");
      } finally {
        setLoading(false);
      }
    },
    [memberId],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Audit Timeline</CardTitle>
        <CardDescription>
          Merged member activity (Portal) and admin actions on this member
          (Backoffice)
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
        <AuditLogTable
          items={items}
          showDomain
          loading={loading}
          hasMore={hasMore}
          onLoadMore={() => void load(nextCursor)}
          emptyText="No audit events for this member yet."
        />
      </CardContent>
    </Card>
  );
}
