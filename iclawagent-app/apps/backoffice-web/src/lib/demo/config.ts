/** Public showcase build: fixture data only, no login, no network, no writes. */
export const DEMO_MODE =
  process.env.NEXT_PUBLIC_DEMO_MODE === "1" ||
  process.env.NEXT_PUBLIC_DEMO_MODE === "true";

/** URL of the member portal demo, linked from the demo banner when set. */
export const DEMO_PORTAL_URL = process.env.NEXT_PUBLIC_DEMO_PORTAL_URL ?? "";
