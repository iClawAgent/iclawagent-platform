"use client";

import Link from "next/link";
import type { AuditDomain, AuditLogListItemDto } from "@iclawagent/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import {
  actorBadgeVariant,
  actorLabel,
  actorTypeLabel,
  outcomeBadgeVariant,
} from "./audit-presenter";

type RowItem = AuditLogListItemDto & { domain?: AuditDomain };

interface AuditLogTableProps {
  items: RowItem[];
  /** Domain used for detail links when rows don't carry their own (single-domain lists). */
  defaultDomain?: AuditDomain;
  /** Show the domain column (merged member timeline). */
  showDomain?: boolean;
  loading?: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  emptyText?: string;
}

export function AuditLogTable({
  items,
  defaultDomain,
  showDomain = false,
  loading = false,
  hasMore,
  onLoadMore,
  emptyText = "No audit events found.",
}: AuditLogTableProps) {
  const columnCount = showDomain ? 6 : 5;
  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Time</TableHead>
            {showDomain && <TableHead>Domain</TableHead>}
            <TableHead>Actor</TableHead>
            <TableHead>Summary</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Outcome</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={columnCount}
                className="text-center text-muted-foreground"
              >
                {loading ? "Loading..." : emptyText}
              </TableCell>
            </TableRow>
          )}
          {items.map((item) => {
            const domain = item.domain ?? defaultDomain ?? "backoffice";
            return (
              <TableRow key={`${domain}-${item.id}`}>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {formatDateTime(item.occurredAt)}
                </TableCell>
                {showDomain && (
                  <TableCell>
                    <Badge variant="outline">{domain}</Badge>
                  </TableCell>
                )}
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Badge variant={actorBadgeVariant(item.actor)}>
                      {actorTypeLabel(item.actor)}
                    </Badge>
                    <span className="max-w-[220px] truncate text-sm">
                      {actorLabel(item.actor)}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Link
                    href={`/audit/${domain}/${item.id}`}
                    className="hover:underline"
                  >
                    {item.summary}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {item.target.type}
                    {item.target.id ? ` · ${item.target.id}` : ""}
                  </p>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{item.category}</Badge>
                </TableCell>
                <TableCell>
                  <Badge variant={outcomeBadgeVariant(item.outcome)}>
                    {item.outcome}
                  </Badge>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {hasMore && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={loading} onClick={onLoadMore}>
            {loading ? "Loading..." : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
