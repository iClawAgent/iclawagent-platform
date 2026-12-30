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
  };
  return colors[status] ?? "text-muted-foreground";
}
