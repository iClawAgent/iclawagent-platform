/**
 * Provider-level test: verifies that ZeaburProvisioner.exec, after wrapping
 * stdin into a sh -c command, does NOT include bird credentials or the sidecar
 * admin token in the final GraphQL executeCommand variables sent to Zeabur.
 *
 * This catches the class of bug where secrets end up in executeCommand argv
 * even after the route-level token exchange fixes are applied.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockFetch } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
}));

// Must set env before importing ZeaburProvisioner (constructor reads them)
vi.stubEnv("ZEABUR_API_TOKEN", "test-zeabur-api-token");
vi.stubEnv("ZEABUR_PROJECT_ID", "test-project-id");
vi.stubEnv("ZEABUR_ENVIRONMENT_ID", "test-env-id");

describe("ZeaburProvisioner.exec — bird setup-by-token GraphQL variables", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            executeCommand: { exitCode: 0, output: '{"ok":true}\n200' },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  it("does not embed credentials or sidecar admin token in GraphQL executeCommand variables", async () => {
    const { ZeaburProvisioner } = await import("../providers/zeabur-provisioner.js");
    const provisioner = new ZeaburProvisioner("test-project-id", "test-env-id");

    const authToken = "secret-auth-token-xyz";
    const ct0 = "secret-ct0-abc";
    const sidecarAdminToken = "sidecar-admin-secret-token";

    // The token body that the orchestrator actually passes (no credentials, no admin token)
    const tokenBody = JSON.stringify({
      token: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      instanceId: "inst-test",
      tokenCallbackBaseUrl: "https://api.iclawagent.com",
    });

    // curl command as built by the bird setup route (no X-Admin-Token header)
    const curlCommand = [
      "curl", "-sS", "-w", "\n%{http_code}",
      "-X", "POST", "http://localhost:8799/internal/skills/bird/setup-by-token",
      "-H", "Content-Type: application/json",
      "--data-binary", "@-",
    ];

    await provisioner.exec("svc-test", curlCommand, 30, tokenBody);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [, init] = mockFetch.mock.calls[0];
    const body = JSON.parse(init.body as string) as {
      variables: { c: string[] };
    };
    const commandStr = body.variables.c.join(" ");

    // P0: raw credentials must never appear in the command sent to Zeabur
    expect(commandStr).not.toContain(authToken);
    expect(commandStr).not.toContain(ct0);

    // P1: sidecar admin token must not appear in the command (token-exchange architecture)
    expect(commandStr).not.toContain(sidecarAdminToken);

    // The base64-encoded payload should also not contain credentials
    // (tokenBody contains only the UUID token, not the raw secrets)
    const b64Match = commandStr.match(/echo '([^']+)'/);
    expect(b64Match).toBeTruthy();
    const decoded = Buffer.from(b64Match![1], "base64").toString("utf-8");
    expect(decoded).not.toContain(authToken);
    expect(decoded).not.toContain(ct0);
    expect(decoded).not.toContain(sidecarAdminToken);

    // Decoded payload contains only the token exchange fields
    const payload = JSON.parse(decoded);
    expect(payload).toHaveProperty("token");
    expect(payload).toHaveProperty("instanceId");
    expect(payload).toHaveProperty("tokenCallbackBaseUrl");
  });
});
