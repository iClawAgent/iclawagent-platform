import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("../supabase/client", () => ({ createClient }));

const API_BASE = "https://api.test.example";
const fetchMock = vi.fn();

/** DEMO_MODE is a module-level constant, so every case re-imports the module. */
async function loadApi(demoMode: string) {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", demoMode);
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", API_BASE);
  vi.resetModules();
  return import("../api");
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** Every GET endpoint in `api.ts`, with arguments that match the fixtures. */
const GET_CALLS: Record<string, unknown[]> = {
  "auth.me": [],
  "members.me": [],
  "members.config": [],
  "subscription.get": [],
  "instances.list": [],
  "instances.regions": [],
  "instances.get": ["demo-7f3a9c"],
  "regions.list": [],
  "onboarding.state": [],
  "telegram.status": [],
  "skills.status": [],
  "skills.gog.status": [],
  "workspace.files": [],
  "workspace.fileRead": ["AGENTS.md"],
  "workspace.skillRead": ["meeting-notes"],
  "workspace.configRead": [],
  "workspace.gatewayStatus": [],
  "backups.list": [],
  "backups.get": ["demo-backup-01"],
  "mobilePairing.status": [
    { instanceId: "demo-7f3a9c", expiresAt: "2026-06-10T08:50:00.000Z", baselineNodeIds: [] },
  ],
  "mobilePairing.devices": ["demo-7f3a9c"],
  "codexOAuth.devicePoll": [],
};

type Endpoint = [name: string, call: (...args: unknown[]) => Promise<unknown>];

function listEndpoints(node: object, prefix = ""): Endpoint[] {
  return Object.entries(node).flatMap(([key, value]): Endpoint[] => {
    const name = `${prefix}${key}`;
    return typeof value === "function"
      ? [[name, value]]
      : listEndpoints(value, `${name}.`);
  });
}

describe("api in demo mode", () => {
  it("serves reads from fixtures without fetch or Supabase", async () => {
    const { api } = await loadApi("1");

    await expect(api.auth.me()).resolves.toMatchObject({
      email: "amy@example.com",
      waitlistStatus: "approved",
    });
    await expect(api.instances.list()).resolves.toMatchObject([{ status: "running" }]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("also accepts NEXT_PUBLIC_DEMO_MODE=true", async () => {
    const { api } = await loadApi("true");
    await expect(api.auth.me()).resolves.toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a write with ApiError demo_disabled", async () => {
    const { api, ApiError } = await loadApi("1");

    const error = await api.instances.stop("x").catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: "demo_disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("covers every endpoint: each read has a fixture, everything else is disabled", async () => {
    const { api } = await loadApi("1");
    const reads: string[] = [];

    for (const [name, call] of listEndpoints(api)) {
      const args = GET_CALLS[name] ?? [{}, {}];
      const outcome = await call(...args).then(
        () => "fixture",
        (err: { code?: string }) => err.code,
      );
      if (outcome === "fixture") reads.push(name);
      else expect(outcome, name).toBe("demo_disabled");
    }

    expect(reads.sort()).toEqual(Object.keys(GET_CALLS).sort());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("reports a read without a fixture instead of falling through to the network", async () => {
    const { api } = await loadApi("1");
    await expect(api.instances.get("unknown")).rejects.toMatchObject({
      status: 404,
      code: "demo_no_fixture",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("can open every file in the workspace list", async () => {
    const { api } = await loadApi("1");
    const { files } = await api.workspace.files();

    for (const file of files) {
      const content = file.path.startsWith("skills/")
        ? await api.workspace.skillRead(file.path.split("/")[1])
        : await api.workspace.fileRead(file.path);
      expect(content).toMatchObject({ name: file.name, sizeBytes: file.sizeBytes });
      expect(content.content).toBeTruthy();
    }
  });
});

describe("api outside demo mode", () => {
  it("calls the API with the session token", async () => {
    createClient.mockReturnValue({
      auth: {
        getSession: async () => ({ data: { session: { access_token: "session-token" } } }),
      },
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "m1" })));
    const { api } = await loadApi("");

    await expect(api.auth.me()).resolves.toEqual({ id: "m1" });

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${API_BASE}/auth/me`, {
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer session-token",
      },
    });
  });
});

describe("ClawHub client in demo mode", () => {
  it("searches and enriches from fixtures", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "1");
    vi.resetModules();
    const { enrichSearchResults, searchSkills } = await import("../clawhub-client");

    const { results } = await searchSkills("summary");
    const { entries } = await enrichSearchResults(results);

    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0]).toMatchObject({ author: "example-author", securityVerdict: "clean" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
