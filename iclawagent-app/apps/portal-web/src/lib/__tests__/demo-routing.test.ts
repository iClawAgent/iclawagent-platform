import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const createServerClient = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({ createServerClient }));

async function visit(path: string, demoMode: string) {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", demoMode);
  vi.resetModules();
  const { updateSession } = await import("../supabase/middleware");
  return updateSession(new NextRequest(`https://demo.example.com${path}`));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("updateSession in demo mode", () => {
  it.each(["/subscription", "/pricing", "/login?redirect=/settings"])(
    "redirects %s to the dashboard",
    async (path) => {
      const response = await visit(path, "1");
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://demo.example.com/dashboard");
      expect(createServerClient).not.toHaveBeenCalled();
    },
  );

  it.each(["/", "/dashboard", "/setup"])("lets %s through without a session", async (path) => {
    const response = await visit(path, "1");
    expect(response.headers.get("location")).toBeNull();
    expect(createServerClient).not.toHaveBeenCalled();
  });
});

describe("updateSession outside demo mode", () => {
  it("still sends a signed-out visitor to the login page", async () => {
    createServerClient.mockReturnValue({
      auth: { getUser: async () => ({ data: { user: null } }) },
    });
    const response = await visit("/dashboard", "");
    expect(response.headers.get("location")).toBe(
      "https://demo.example.com/login?redirect=%2Fdashboard",
    );
  });
});
