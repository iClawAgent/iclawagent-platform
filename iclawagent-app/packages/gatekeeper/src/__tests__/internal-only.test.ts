import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { internalOnly } from "../middleware/internal-only.js";

function createApp(): Hono {
  const app = new Hono();
  app.use("/internal/*", internalOnly);
  app.get("/internal/test", (c) => c.json({ ok: true }));
  return app;
}

describe("internalOnly middleware", () => {
  const app = createApp();

  it("allows requests without proxy headers", async () => {
    const res = await app.request("/internal/test");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });

  it("blocks requests with Fly-Client-IP header", async () => {
    const res = await app.request("/internal/test", {
      headers: { "Fly-Client-IP": "1.2.3.4" },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("forbidden");
  });

  it("blocks requests with X-Forwarded-For header", async () => {
    const res = await app.request("/internal/test", {
      headers: { "X-Forwarded-For": "5.6.7.8" },
    });
    expect(res.status).toBe(403);
  });

  it("blocks requests with both proxy headers", async () => {
    const res = await app.request("/internal/test", {
      headers: {
        "Fly-Client-IP": "1.2.3.4",
        "X-Forwarded-For": "5.6.7.8",
      },
    });
    expect(res.status).toBe(403);
  });
});
