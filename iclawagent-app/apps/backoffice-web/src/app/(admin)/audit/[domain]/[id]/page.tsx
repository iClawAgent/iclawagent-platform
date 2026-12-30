"use client";

export const runtime = "edge";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { isAuditDomain, type AuditLogDetailDto } from "@iclawagent/shared";
import { AuditDetailPanel } from "@/components/audit/audit-detail-panel";

export default function AuditDetailPage({
  params,
}: {
  params: Promise<{ domain: string; id: string }>;
}) {
  const { domain, id } = use(params);
  const router = useRouter();
  const { admin, loading: adminLoading } = useAdmin();
  const [detail, setDetail] = useState<AuditLogDetailDto | null>(null);
  const [loading, setLoading] = useState(true);

  const validDomain = isAuditDomain(domain);

  useEffect(() => {
    if (!admin || !validDomain) {
      if (!validDomain) setLoading(false);
      return;
    }
    api.auditLogs
      .detail(domain, id)
      .then(setDetail)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [admin, domain, id, validDomain]);

  if (adminLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!validDomain || !detail) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-lg font-medium">Audit record not found</p>
        <Button variant="ghost" className="mt-4" onClick={() => router.back()}>
          Go Back
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Audit Event</h1>
          <p className="text-sm text-muted-foreground">
            {detail.domain} · {detail.id}
          </p>
        </div>
      </div>
      <AuditDetailPanel detail={detail} />
    </div>
  );
}
