import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDbFrom } = vi.hoisted(() => ({ mockDbFrom: vi.fn() }));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockDbFrom }),
}));

const {
  classifyWaitlistBackfill,
  getWaitlistBackfillVerdict,
  logWaitlistBackfillCheck,
  resetWaitlistBackfillCache,
} = await import("../lib/waitlist-backfill-check.js");

/** `select(col, { count, head }).eq(col, val)` resolving to a count. */
function wireCounts(counts: { activeMembers?: number; approved?: number }, errors: {
  members?: unknown;
  waitlist?: unknown;
} = {}) {
  mockDbFrom.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => {
        if (table === "members") {
          return Promise.resolve(
            errors.members
              ? { count: null, error: errors.members }
              : { count: counts.activeMembers ?? 0, error: null },
          );
        }
        if (table === "waitlist_entries") {
          return Promise.resolve(
            errors.waitlist
              ? { count: null, error: errors.waitlist }
              : { count: counts.approved ?? 0, error: null },
          );
        }
        throw new Error(`unexpected table: ${table}`);
      },
    }),
  }));
}

describe("classifyWaitlistBackfill — pure decision rule", () => {
  it("flag off -> not_applicable regardless of counts", () => {
    expect(
      classifyWaitlistBackfill({ enabled: false, activeMemberCount: 10, approvedWaitlistCount: 0 }),
    ).toBe("not_applicable");
  });

  it("flag on, active members exist, zero approved -> missing_backfill", () => {
    expect(
      classifyWaitlistBackfill({ enabled: true, activeMemberCount: 10, approvedWaitlistCount: 0 }),
    ).toBe("missing_backfill");
  });

  it("flag on, active members exist, some approved -> ok", () => {
    expect(
      classifyWaitlistBackfill({ enabled: true, activeMemberCount: 10, approvedWaitlistCount: 1 }),
    ).toBe("ok");
  });

  it("flag on, no active members -> ok (fresh environment must not cry wolf)", () => {
    expect(
      classifyWaitlistBackfill({ enabled: true, activeMemberCount: 0, approvedWaitlistCount: 0 }),
    ).toBe("ok");
  });
});

describe("getWaitlistBackfillVerdict", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetWaitlistBackfillCache();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("flag off -> not_applicable with zero DB I/O", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    mockDbFrom.mockImplementation(() => {
      throw new Error("must not query");
    });
    expect(await getWaitlistBackfillVerdict()).toBe("not_applicable");
    expect(mockDbFrom).not.toHaveBeenCalled();
  });

  it("flag on, active members with zero approved -> missing_backfill", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({ activeMembers: 42, approved: 0 });
    expect(await getWaitlistBackfillVerdict()).toBe("missing_backfill");
  });

  it("flag on, backfill present -> ok", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({ activeMembers: 42, approved: 42 });
    expect(await getWaitlistBackfillVerdict()).toBe("ok");
  });

  it("DB error -> unknown, never a false missing_backfill and never a false ok", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({}, { members: { message: "connection reset" } });
    expect(await getWaitlistBackfillVerdict()).toBe("unknown");
  });

  it("a settled ok is cached — no repeat queries on a polled /readyz", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({ activeMembers: 1, approved: 1 });
    expect(await getWaitlistBackfillVerdict(1_000)).toBe("ok");
    expect(await getWaitlistBackfillVerdict(999_000)).toBe("ok");
    expect(mockDbFrom).toHaveBeenCalledTimes(2); // one pair of counts, once
  });

  it("missing_backfill re-checks after the interval, so running the backfill clears it without a restart", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({ activeMembers: 42, approved: 0 });
    expect(await getWaitlistBackfillVerdict(1_000)).toBe("missing_backfill");

    // Within the throttle window: cached, no new queries.
    expect(await getWaitlistBackfillVerdict(2_000)).toBe("missing_backfill");
    expect(mockDbFrom).toHaveBeenCalledTimes(2);

    // Admin runs the backfill; past the window the verdict flips.
    wireCounts({ activeMembers: 42, approved: 42 });
    expect(await getWaitlistBackfillVerdict(60_000)).toBe("ok");
  });

  it("unknown also re-checks, so a boot-time DB blip self-heals", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireCounts({}, { waitlist: { message: "down" } });
    expect(await getWaitlistBackfillVerdict(1_000)).toBe("unknown");

    wireCounts({ activeMembers: 5, approved: 5 });
    expect(await getWaitlistBackfillVerdict(60_000)).toBe("ok");
  });
});

describe("logWaitlistBackfillCheck", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetWaitlistBackfillCache();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("logs an actionable error only on missing_backfill", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("WAITLIST_ENABLED", "true");

    wireCounts({ activeMembers: 1, approved: 1 });
    await logWaitlistBackfillCheck();
    expect(spy).not.toHaveBeenCalled();

    resetWaitlistBackfillCache();
    wireCounts({ activeMembers: 1, approved: 0 });
    await logWaitlistBackfillCheck();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toContain("WAITLIST MISCONFIGURED");

    spy.mockRestore();
  });
});
