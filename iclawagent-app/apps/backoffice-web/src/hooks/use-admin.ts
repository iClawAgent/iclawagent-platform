"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import type { BackofficeAuthMeResponse } from "@iclawagent/shared";

export function useAdmin() {
  const router = useRouter();
  const [admin, setAdmin] = useState<BackofficeAuthMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.auth
      .me()
      .then((data) => {
        if (cancelled) return;
        setAdmin(data);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          router.replace("/login?error=not_admin");
        } else {
          setError(err instanceof Error ? err.message : "unknown_error");
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return { admin, loading, error };
}
