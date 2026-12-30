/**
 * Public showcase mode: fixture data only, no login, no backend, no writes.
 * Keep the literal `process.env.NEXT_PUBLIC_DEMO_MODE` references — Next only
 * inlines them into the client bundle in this exact form.
 */
export const DEMO_MODE =
  process.env.NEXT_PUBLIC_DEMO_MODE === "1" ||
  process.env.NEXT_PUBLIC_DEMO_MODE === "true";

/** URL of the admin console demo, linked from the demo banner when set. */
export const DEMO_ADMIN_URL = process.env.NEXT_PUBLIC_DEMO_ADMIN_URL ?? "";

/**
 * Spread onto a control AFTER its own `disabled` / `title` props. Returns
 * nothing outside demo mode, so the control keeps its normal behaviour.
 * `data-demo-disabled` re-enables hover (see globals.css) so the title shows.
 */
export function demoDisabledProps(): {
  disabled?: true;
  title?: string;
  "data-demo-disabled"?: "";
} {
  if (!DEMO_MODE) return {};
  return { disabled: true, title: "Disabled in demo", "data-demo-disabled": "" };
}
