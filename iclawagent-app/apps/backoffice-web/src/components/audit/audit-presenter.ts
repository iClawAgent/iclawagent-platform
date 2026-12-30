import type { AuditActorDto, AuditOutcome } from "@iclawagent/shared";

/**
 * Presentation helpers for audit rows. Row labelling is keyed off
 * domain + actor_type (never category/summary alone): a supabase_user denial
 * must always read as a security event, never as an admin action.
 */

export function actorLabel(actor: AuditActorDto): string {
  switch (actor.type) {
    case "admin":
      return actor.email ?? actor.userId ?? "Admin";
    case "supabase_user":
      return `Supabase user ${actor.supabaseUserId ?? "unknown"}`;
    case "member":
      return actor.email ?? actor.memberId ?? "Member";
    case "payment_provider":
      return "Payment provider";
    case "system":
      return "System";
  }
}

export function actorTypeLabel(actor: AuditActorDto): string {
  switch (actor.type) {
    case "admin":
      return "Admin";
    case "supabase_user":
      return "Security";
    case "member":
      return "Member";
    case "payment_provider":
      return "Provider";
    case "system":
      return "System";
  }
}

export function actorBadgeVariant(
  actor: AuditActorDto,
): "default" | "secondary" | "destructive" | "outline" | "success" | "warning" {
  switch (actor.type) {
    case "supabase_user":
      return "destructive";
    case "admin":
      return "default";
    case "member":
      return "secondary";
    default:
      return "outline";
  }
}

export function outcomeBadgeVariant(
  outcome: AuditOutcome,
): "default" | "secondary" | "destructive" | "outline" | "success" | "warning" {
  switch (outcome) {
    case "success":
      return "success";
    case "partial":
      return "warning";
    case "failure":
    case "denied":
      return "destructive";
  }
}
