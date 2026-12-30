import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createServerClient } = vi.hoisted(() => ({ createServerClient: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient }));

async function visit(path: string, demoMode: string) {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", demoMode);
  vi.resetModules();
  const { updateSession } = await import("../../supabase/middleware");
  return updateSession(new NextRequest(`https://demo.example.com${path}`));
}

beforeEach(() => {
  createServerClient.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("updateSession with demo mode on", () => {
  afterEach(() => {
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it.each(["/", "/members", "/audit/portal", "/waitlist"])("lets %s through", async (path) => {
    const res = await visit(path, "1");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it.each(["/login?redirect=%2Fmembers", "/zeabur-servers", "/auth/google", "/auth/callback?code=x"])(
    "redirects %s to the dashboard",
    async (path) => {
      const res = await visit(path, "1");
      expect(res.headers.get("location")).toBe("https://demo.example.com/");
    },
  );
});

describe("updateSession with demo mode off", () => {
  it("still sends signed-out visitors to the login page", async () => {
    createServerClient.mockReturnValue({
      auth: { getUser: async () => ({ data: { user: null } }) },
    });
    const res = await visit("/members", "");
    expect(createServerClient).toHaveBeenCalledOnce();
    expect(res.headers.get("location")).toBe(
      "https://demo.example.com/login?redirect=%2Fmembers",
    );
  });
});
