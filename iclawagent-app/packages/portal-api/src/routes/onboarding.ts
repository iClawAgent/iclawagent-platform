import { Hono } from "hono";
import { buildPortalOnboardingState } from "../services/onboarding-state.js";

export const onboardingRouter = new Hono();

onboardingRouter.get("/onboarding/state", async (c) => {
  const user = c.get("user");
  const state = await buildPortalOnboardingState(user.id);

  if (!state) {
    return c.json({ error: "onboarding_state_not_found" }, 404);
  }

  return c.json(state);
});
