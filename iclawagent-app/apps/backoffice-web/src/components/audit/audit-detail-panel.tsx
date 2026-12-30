"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { AuditLogDetailDto } from "@iclawagent/shared";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";
import {
  actorBadgeVariant,
  actorLabel,
  actorTypeLabel,
  outcomeBadgeVariant,
} from "./audit-presenter";

/**
 * Detail view for one audit record. Only renders what the API already
 * sanitized: registry-approved metadata, derived target, and write-time
 * secret_state markers — nothing here re-derives or un-redacts.
 */
export function AuditDetailPanel({ detail }: { detail: AuditLogDetailDto }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{detail.summary}</CardTitle>
          <CardDescription>
            <span className="font-mono">{detail.action}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <DetailRow label="Domain">
            <Badge variant="outline">{detail.domain}</Badge>
          </DetailRow>
          <DetailRow label="Category">
            <Badge variant="outline">{detail.category}</Badge>
          </DetailRow>
          <DetailRow label="Outcome">
            <Badge variant={outcomeBadgeVariant(detail.outcome)}>
              {detail.outcome}
            </Badge>
          </DetailRow>
          <DetailRow label="Actor">
            <span className="flex items-center gap-2">
              <Badge variant={actorBadgeVariant(detail.actor)}>
                {actorTypeLabel(detail.actor)}
              </Badge>
              <span className="text-sm">{actorLabel(detail.actor)}</span>
            </span>
          </DetailRow>
          <DetailRow label="Occurred at">
            <span className="text-sm">{formatDateTime(detail.occurredAt)}</span>
          </DetailRow>
          <DetailRow label="Target">
            <span className="text-sm font-mono">
              {detail.target.type}
              {detail.target.id ? ` · ${detail.target.id}` : ""}
            </span>
          </DetailRow>
          {detail.targetMemberId && (
            <DetailRow label="Member">
              <Link
                href={`/members/${detail.targetMemberId}`}
                className="text-sm font-mono hover:underline"
              >
                {detail.targetMemberId}
              </Link>
            </DetailRow>
          )}
          <DetailRow label="Request ID">
            <span className="text-sm font-mono">{detail.requestId ?? "—"}</span>
          </DetailRow>
          <DetailRow label="Source">
            <span className="text-sm font-mono">
              {detail.source} · schema v{detail.schemaVersion}
            </span>
          </DetailRow>
          <DetailRow label="Record ID">
            <span className="text-sm font-mono">{detail.id}</span>
          </DetailRow>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Changes</CardTitle>
            <CardDescription>
              Write-time sanitized values; secrets appear only as state markers
            </CardDescription>
          </CardHeader>
          <CardContent>
            {Object.keys(detail.changes).length > 0 ? (
              <JsonBlock value={detail.changes} />
            ) : (
              <p className="text-sm text-muted-foreground">No field changes recorded.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Metadata</CardTitle>
            <CardDescription>Registry-approved keys only</CardDescription>
          </CardHeader>
          <CardContent>
            {Object.keys(detail.metadata).length > 0 ? (
              <JsonBlock value={detail.metadata} />
            ) : (
              <p className="text-sm text-muted-foreground">
                No visible metadata for this event.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function JsonBlock({ value }: { value: Record<string, unknown> }) {
  return (
    <pre className="overflow-x-auto rounded-md border bg-muted/50 p-3 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
