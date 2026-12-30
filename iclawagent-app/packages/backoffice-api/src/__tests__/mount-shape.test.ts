import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Mirrors packages/portal-api/src/__tests__/mount-shape.test.ts. The two are
// deliberately not shared via packages/shared: this is test-only wiring
// enforcement, not a cross-package runtime contract, and each service must be
// able to assert against its own index.ts without importing the other's.
function collectUseMounts(source: string): string[] {
  return [...source.matchAll(/app\.use\(\s*"([^"]+)"/g)].map((m) => m[1]);
}

function findRedundantBareMounts(mounts: string[]): string[] {
  const all = new Set(mounts);
  return mounts
    .filter((p) => p.endsWith("/*"))
    .map((p) => p.slice(0, -2))
    .filter((bare) => bare.length > 0 && all.has(bare));
}

describe("backoffice-api index.ts mount table", () => {
  // A "/x/*" mount already matches the bare "/x" path in Hono, so a second
  // bare mount makes both match and runs adminAuthMiddleware twice — two
  // auth.getUser round trips plus two `users` lookups per request. See
  // packages/portal-api/src/__tests__/mount-shape.test.ts for the behavioural
  // pin on the Hono semantics this relies on.
  it("has no redundant bare mount beside a '/*' mount", () => {
    const source = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");
    const mounts = collectUseMounts(source);

    // Guard the guard: a regex that matched nothing would pass vacuously.
    expect(mounts.length).toBeGreaterThan(8);
    expect(mounts).toContain("/waitlist/*");

    expect(findRedundantBareMounts(mounts)).toEqual([]);
  });

  it("keeps '/audit-logs/*' as the sole access gate for both audit tables", () => {
    // Audit reads bypass RLS via the service-role client, so losing this mount
    // would expose both audit tables. Unrelated to the redundancy check above,
    // but this is the file that reads the mount table.
    const source = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");
    expect(collectUseMounts(source)).toContain("/audit-logs/*");
  });
});
