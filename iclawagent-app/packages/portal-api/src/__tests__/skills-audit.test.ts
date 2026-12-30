import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockInstallLogInsert,
  mockListInstances,
  mockSkillsInstall,
  mockSkillsUpdate,
  mockSkillsUninstall,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockInstallLogInsert: vi.fn(),
  mockListInstances: vi.fn(),
  mockSkillsInstall: vi.fn(),
  mockSkillsUpdate: vi.fn(),
  mockSkillsUninstall: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      if (table === "skill_install_logs") return { insert: mockInstallLogInsert };
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  listInstances: mockListInstances,
  skillsInstall: mockSkillsInstall,
  skillsUpdate: mockSkillsUpdate,
  skillsUninstall: mockSkillsUninstall,
}));

const { skillsRouter } = await import("../routes/skills.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", skillsRouter);

const RUNNING_INSTANCE = { id: "inst-1", memberId: "member-1", status: "running" };

describe("POST /skills/install — portal.skill.install (P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockInstallLogInsert.mockResolvedValue({ error: null });
    mockListInstances.mockResolvedValue([RUNNING_INSTANCE]);
  });

  it("emits portal.skill.install with the slug and install_status transition", async () => {
    mockSkillsInstall.mockResolvedValue({ ok: true, message: "installed" });

    const res = await app.request("/skills/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "weather-skill" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.skill.install");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("skill");
    expect(row.target_id).toBe("weather-skill");
    expect(row.changes.slug).toEqual({ before: null, after: "weather-skill" });
    expect(row.changes.install_status).toEqual({ before: null, after: "installed" });
  });

  it("does not write an audit row when no instance is running", async () => {
    mockListInstances.mockResolvedValue([]);

    const res = await app.request("/skills/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "weather-skill" }),
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("rejects an invalid slug before touching the orchestrator or writing audit", async () => {
    const res = await app.request("/skills/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "Invalid Slug!" }),
    });

    expect(res.status).toBe(400);
    expect(mockAuditInsert).not.toHaveBeenCalled();
    expect(mockSkillsInstall).not.toHaveBeenCalled();
  });
});

describe("PATCH /skills/update — portal.skill.update secret redaction (P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockListInstances.mockResolvedValue([RUNNING_INSTANCE]);
  });

  it("classifies skill_secret.apiKey as a redacted secret_state transition, never the raw key", async () => {
    mockSkillsUpdate.mockResolvedValue({ ok: true });

    const res = await app.request("/skills/update", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillKey: "weather-skill", apiKey: "sk-super-secret-value" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.skill.update");
    expect(row.target_id).toBe("weather-skill");
    expect(row.changed_fields).toContain("skill_secret.apiKey");
    expect(row.changes["skill_secret.apiKey"]).toEqual({
      before: "present",
      after: "rotated",
      redacted: true,
    });
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("sk-super-secret-value");
  });

  it("classifies an allowlisted skill_env key (e.g. 'enabled') as plain, not secret", async () => {
    mockSkillsUpdate.mockResolvedValue({ ok: true });

    const res = await app.request("/skills/update", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillKey: "weather-skill", env: { enabled: "true" } }),
    });

    expect(res.status).toBe(200);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.changed_fields).toContain("skill_env.enabled");
    expect(row.changes["skill_env.enabled"]).toEqual({ before: null, after: "true" });
  });

  it("classifies a non-allowlisted skill_env key as a redacted secret_state transition (default fail-closed)", async () => {
    mockSkillsUpdate.mockResolvedValue({ ok: true });

    const res = await app.request("/skills/update", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillKey: "weather-skill", env: { SOME_API_KEY: "raw-secret-env-value" } }),
    });

    expect(res.status).toBe(200);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.changed_fields).toContain("skill_env.SOME_API_KEY");
    expect(row.changes["skill_env.SOME_API_KEY"]).toEqual({
      before: "present",
      after: "rotated",
      redacted: true,
    });
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("raw-secret-env-value");
  });

  it("emits the enabled toggle as a plain before/after change", async () => {
    mockSkillsUpdate.mockResolvedValue({ ok: true });

    const res = await app.request("/skills/update", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillKey: "weather-skill", enabled: false }),
    });

    expect(res.status).toBe(200);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.changes.enabled).toEqual({ before: null, after: false });
  });

  it("does not write an audit row when skillKey is missing (400 before any orchestrator call)", async () => {
    const res = await app.request("/skills/update", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });

    expect(res.status).toBe(400);
    expect(mockAuditInsert).not.toHaveBeenCalled();
    expect(mockSkillsUpdate).not.toHaveBeenCalled();
  });
});

describe("DELETE /skills/uninstall — portal.skill.uninstall (P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockInstallLogInsert.mockResolvedValue({ error: null });
    mockListInstances.mockResolvedValue([RUNNING_INSTANCE]);
  });

  it("emits portal.skill.uninstall with the inverse buildChange(slug, undefined) normalized to after=null", async () => {
    mockSkillsUninstall.mockResolvedValue({ ok: true, message: "removed" });

    const res = await app.request("/skills/uninstall", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "weather-skill" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.skill.uninstall");
    expect(row.target_id).toBe("weather-skill");
    // P1 buildChange(undefined) normalization: `after` must be present-as-null,
    // not silently dropped by JSON.stringify.
    expect(row.changes.slug).toEqual({ before: "weather-skill", after: null });
    expect(row.changes.slug).toHaveProperty("after");
  });

  it("does not write an audit row when no instance is running", async () => {
    mockListInstances.mockResolvedValue([]);

    const res = await app.request("/skills/uninstall", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "weather-skill" }),
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });
});
