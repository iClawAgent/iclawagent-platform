import type { MemberRow, PortalAuthMeResponse, PortalWaitlistStatus } from "@iclawagent/shared";

/**
 * Shared response mapper for every producer of `PortalAuthMeResponse`
 * (`GET /auth/me`, `GET /members/me`, `PATCH /members/me`). Adding the
 * waitlist fields here — instead of letting each route hand-roll its own
 * object literal — is what keeps them from drifting (D8): a convenience
 * literal such as `{ enabled: false, status: "none" }` at any one call site
 * would silently fail the gate open at that surface only.
 */
export function toAuthResponse(
  row: MemberRow,
  waitlist: { enabled: boolean; status: PortalWaitlistStatus },
): PortalAuthMeResponse {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    plan: row.plan,
    status: row.status,
    telegramUserId: row.telegram_user_id,
    telegramBotType: row.telegram_bot_type,
    createdAt: row.created_at,
    waitlistEnabled: waitlist.enabled,
    waitlistStatus: waitlist.status,
  };
}
