import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";

// index.ts calls validateEnv() and serve() at module scope, so it cannot be
// imported here. The mount table is read as source instead — the only way to
// assert this wiring invariant without booting a server.
export function collectUseMounts(source: string): string[] {
  return [...source.matchAll(/app\.use\(\s*"([^"]+)"/g)].map((m) => m[1]);
}

/**
 * A trailing "/x/*" mount already matches the bare "/x" path in Hono, so
 * pairing it with a second bare "/x" mount makes BOTH match and runs the whole
 * chain twice. Returns the bare paths that are redundant.
 */
export function findRedundantBareMounts(mounts: string[]): string[] {
  const all = new Set(mounts);
  return mounts
    .filter((p) => p.endsWith("/*"))
    .map((p) => p.slice(0, -2))
    .filter((bare) => bare.length > 0 && all.has(bare));
}

describe("Hono mount semantics", () => {
  // These two pin the behaviour every "/x/*"-only mount in index.ts depends on.
  // If a Hono upgrade ever changed it, bare-path endpoints would silently lose
  // authMiddleware and rateLimiter, and these are what would catch it.
  it("a single '/x/*' mount covers the bare path exactly once", async () => {
    const app = new Hono();
    let runs = 0;
    app.use("/waitlist/*", async (_c, next) => {
      runs += 1;
      await next();
    });
    app.post("/waitlist", (c) => c.json({ ok: true }));

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(200);
    expect(runs).toBe(1);
  });

  it("pairing it with a bare mount double-runs the chain", async () => {
    // Documents the concrete cost of the mounts this test file guards against:
    // two auth.getUser round trips and two redis.incr calls per request.
    const app = new Hono();
    let runs = 0;
    const count = async (_c: unknown, next: () => Promise<void>) => {
      runs += 1;
      await next();
    };
    app.use("/waitlist/*", count);
    app.use("/waitlist", count);
    app.post("/waitlist", (c) => c.json({ ok: true }));

    await app.request("/waitlist", { method: "POST" });
    expect(runs).toBe(2);
  });

  it("a bare mount does NOT match sub-paths, so '/x'-only mounts stay scoped", async () => {
    const app = new Hono();
    let runs = 0;
    app.use("/checkout", async (_c, next) => {
      runs += 1;
      await next();
    });
    app.post("/checkout/confirm", (c) => c.json({ ok: true }));

    await app.request("/checkout/confirm", { method: "POST" });
    expect(runs).toBe(0);
  });
});

describe("findRedundantBareMounts", () => {
  it("flags a '/x/*' + '/x' pair", () => {
    expect(findRedundantBareMounts(["/backups/*", "/backups"])).toEqual(["/backups"]);
  });

  it("accepts a bare mount with no '/*' sibling", () => {
    expect(findRedundantBareMounts(["/checkout", "/members/*"])).toEqual([]);
  });

  it("ignores the catch-all '*' mount", () => {
    expect(findRedundantBareMounts(["*", "/members/*"])).toEqual([]);
  });
});

describe("portal-api index.ts mount table", () => {
  it("has no redundant bare mount beside a '/*' mount", () => {
    const source = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");
    const mounts = collectUseMounts(source);

    // Guard the guard: a regex that matched nothing would pass vacuously.
    expect(mounts.length).toBeGreaterThan(10);
    expect(mounts).toContain("/waitlist/*");

    expect(findRedundantBareMounts(mounts)).toEqual([]);
  });
});
