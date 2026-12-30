import type { BackofficeWaitlistListItem } from "@iclawagent/shared";
import { addHours, demoMembers, FIRST_PENDING_INDEX } from "./members";

const FIRST_REQUEST_INDEX = 19;
const LATEST_APPROVAL = "2026-08-28T07:40:00.000Z";

/** Newest first, as the API returns them: four pending, five approved. */
export const demoWaitlist: BackofficeWaitlistListItem[] = demoMembers
  .slice(FIRST_REQUEST_INDEX)
  .map((member, offset): BackofficeWaitlistListItem => {
    const index = FIRST_REQUEST_INDEX + offset;
    const approved = index < FIRST_PENDING_INDEX;
    const latest = index === FIRST_PENDING_INDEX - 1;
    return {
      memberId: member.id,
      email: member.email,
      displayName: member.displayName,
      plan: member.plan,
      memberStatus: member.status,
      appliedAt: addHours(member.createdAt, 1),
      waitlistStatus: approved ? "approved" : "pending",
      approvedAt: !approved
        ? null
        : latest
          ? LATEST_APPROVAL
          : addHours(member.createdAt, 25),
    };
  })
  .reverse();
