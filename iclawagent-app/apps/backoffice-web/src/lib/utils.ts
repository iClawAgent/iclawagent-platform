import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("zh-TW", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDateTime(dateStr: string): string {
  return new Date(dateStr).toLocaleString("zh-TW", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function planLabel(plan: string): string {
  const labels: Record<string, string> = {
    free_trial: "Free",
    plus: "Plus",
    pro: "Pro",
  };
  return labels[plan] ?? plan;
}

export function statusColor(status: string): string {
  const colors: Record<string, string> = {
    running: "text-green-500",
    stopped: "text-yellow-500",
    provisioning: "text-blue-500",
    error: "text-red-500",
    destroyed: "text-muted-foreground",
    active: "text-green-500",
    disabled: "text-red-500",
    started: "text-green-500",
  };
  return colors[status] ?? "text-muted-foreground";
}

export function statusBadgeVariant(
  status: string,
): "default" | "success" | "warning" | "destructive" | "secondary" | "outline" {
  const map: Record<string, "success" | "warning" | "destructive" | "secondary"> = {
    running: "success",
    started: "success",
    active: "success",
    stopped: "warning",
    provisioning: "secondary",
    error: "destructive",
    destroyed: "secondary",
    disabled: "destructive",
    disconnected: "destructive",
    token_invalid: "destructive",
  };
  return map[status] ?? "outline";
}
