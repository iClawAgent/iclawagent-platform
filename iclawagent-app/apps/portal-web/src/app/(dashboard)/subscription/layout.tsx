import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { DEMO_MODE } from "@/lib/demo/config";

// The demo site does not show the subscription page. The middleware already
// redirects it; this guard covers any request that does not pass through it.
export default function SubscriptionLayout({ children }: { children: ReactNode }) {
  if (DEMO_MODE) redirect("/dashboard");
  return children;
}
