import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";

const { mockGetUser } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    auth: { getUser: mockGetUser },
  }),
}));

const { authMiddleware } = await import("../middleware/auth.js");

const app = new Hono();
app.use("/protected/*", authMiddleware);
app.get("/protected/me", (c) => c.json(c.var.user));

describe("authMiddleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects request without Authorization header", async () => {
    const res = await app.request("/protected/me");
    expect(res.status).toBe(401);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("missing_authorization");
  });

  it("rejects non-Bearer token", async () => {
    const res = await app.request("/protected/me", {
      headers: { Authorization: "Basic abc" },
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("missing_authorization");
  });

  it("rejects empty Bearer token (Headers API trims trailing space)", async () => {
    const res = await app.request("/protected/me", {
      headers: { Authorization: "Bearer " },
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("missing_authorization");
  });

  it("rejects invalid JWT (Supabase returns error)", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: new Error("invalid"),
    });

    const res = await app.request("/protected/me", {
      headers: { Authorization: "Bearer invalid-jwt" },
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("invalid_token");
  });

  it("passes valid user to context", async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: "user-123", email: "test@example.com" },
      },
      error: null,
    });

    const res = await app.request("/protected/me", {
      headers: { Authorization: "Bearer valid-jwt" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ id: "user-123", email: "test@example.com" });
  });

  it("handles user with no email", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-456", email: null } },
      error: null,
    });

    const res = await app.request("/protected/me", {
      headers: { Authorization: "Bearer valid-jwt" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.email).toBe("");
  });
});
