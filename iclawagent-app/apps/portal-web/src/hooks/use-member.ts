"use client";

import { useCallback, useEffect, useState } from "react";
import type { PortalAuthMeResponse } from "@iclawagent/shared";
import { api } from "@/lib/api";

export function useMember() {
  const [member, setMember] = useState<PortalAuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.auth.me();
      setMember(data);
    } catch {
      setMember(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { member, loading, refresh };
}
