import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import {
  OPENCLAW_STATE_ROOT_PREP_SNIPPET,
  OPENCLAW_GATEWAY_BOOTSTRAP_CMD,
  FLY_SIDECAR_CMD,
} from "../lib/bootstrap-cmd.js";

describe("OPENCLAW_STATE_ROOT_PREP_SNIPPET", () => {
  it("derives STATE from OPENCLAW_STATE_DIR env, defaulting to /root/.openclaw (Phase 4: /data fallback removed)", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      "STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}",
    );
  });

  it("does NOT create $HOME/.openclaw symlink (removed in Phase 2)", () => {
    // Phase 2: volume is mounted directly at the native state root.
    // The $HOME/.openclaw -> $STATE symlink was removed because OpenClaw's
    // exec-approvals guard refuses symlinked parent directories.
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain("HOME_OPENCLAW");
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain('ln -sfn "$STATE" "$HOME');
  });

  it("does NOT contain unconditional rm -rf ~/.openclaw", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain("rm -rf ~/.openclaw");
  });

  it("guards mkdir against non-writable state dir", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      'mkdir -p "$STATE"',
    );
  });

  it("creates credentials subdir with chmod 700", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      '"$STATE/credentials"',
    );
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain("chmod 700");
  });

  it("exposes persisted bird binary on system PATH before OpenClaw starts", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      '[ -x "$STATE/.iclaw/bin/bird" ]',
    );
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      'ln -sfn "$STATE/.iclaw/bin/bird" /usr/local/bin/bird',
    );
  });

  it("exposes persisted gog binary on system PATH before OpenClaw starts", () => {
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      '[ -x "$STATE/.iclaw/bin/gog" ]',
    );
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).toContain(
      'ln -sfn "$STATE/.iclaw/bin/gog" /usr/local/bin/gog',
    );
  });
});

describe("OPENCLAW_GATEWAY_BOOTSTRAP_CMD", () => {
  it("is a three-element tuple [sh, -lc, <script>]", () => {
    expect(OPENCLAW_GATEWAY_BOOTSTRAP_CMD[0]).toBe("sh");
    expect(OPENCLAW_GATEWAY_BOOTSTRAP_CMD[1]).toBe("-lc");
    expect(typeof OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2]).toBe("string");
  });

  it("runs state-root prep before gateway loop", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    const prepIdx = script.indexOf("STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}");
    const birdIdx = script.indexOf('ln -sfn "$STATE/.iclaw/bin/bird"');
    const gogIdx = script.indexOf('ln -sfn "$STATE/.iclaw/bin/gog"');
    const gatewayIdx = script.indexOf("node openclaw.mjs gateway");
    expect(prepIdx).toBeGreaterThanOrEqual(0);
    expect(birdIdx).toBeGreaterThan(prepIdx);
    expect(gogIdx).toBeGreaterThan(birdIdx);
    expect(gatewayIdx).toBeGreaterThanOrEqual(0);
    expect(birdIdx).toBeLessThan(gatewayIdx);
    expect(gogIdx).toBeLessThan(gatewayIdx);
  });

  it("still seeds the config file (CFG= line)", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    expect(script).toContain("CFG=${OPENCLAW_CONFIG_PATH:-$STATE/openclaw.json}");
  });

  it("still sets dangerouslyAllowHostHeaderOriginFallback", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    expect(script).toContain("dangerouslyAllowHostHeaderOriginFallback");
  });

  it("is valid /bin/sh syntax", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    expect(script).not.toContain("do;");
    execFileSync("sh", ["-n"], { input: script });
  });

  it("waits for the daemonized gateway worker before restarting", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    const gatewayStartIdx = script.indexOf("node openclaw.mjs gateway --allow-unconfigured");
    // Match the worker by exact comm via `-x`, not `-f` (which would self-match
    // this supervisor shell's own command line). See bootstrap-cmd.ts.
    const processCheckIdx = script.indexOf('pgrep -x "openclaw|openclaw-gatewa"');
    const restartLogIdx = script.indexOf("[gateway] exited with $EC");

    expect(gatewayStartIdx).toBeGreaterThanOrEqual(0);
    expect(processCheckIdx).toBeGreaterThan(gatewayStartIdx);
    expect(restartLogIdx).toBeGreaterThan(processCheckIdx);
    expect(script).toContain(
      'while pgrep -x "openclaw|openclaw-gatewa" >/dev/null 2>&1; do sleep 5; done',
    );
  });

  it("cleans up the gateway worker by exact process name on restart", () => {
    const script = OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2];
    expect(script).toContain("node openclaw.mjs gateway stop");
    expect(script).toContain('pkill -x "openclaw|openclaw-gatewa"');
    // Must NOT use `pkill -f` against the gateway command line: it would match
    // this supervisor shell (PID 1) and could take the container down.
    expect(script).not.toContain('pkill -f "[o]penclaw.mjs gateway"');
  });

  it("does NOT contain unconditional rm -rf ~/.openclaw", () => {
    expect(OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2]).not.toContain("rm -rf ~/.openclaw");
  });
});

describe("OPENCLAW_STATE_ROOT_PREP_SNIPPET — Phase 4 /data removal", () => {
  it("does NOT contain /data fallback (Phase 4: /data is no longer supported)", () => {
    // Phase 4: the STATE fallback changed from /data to /root/.openclaw.
    // /data must not appear as a shell default in the snippet.
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain(":-/data}");
  });

  it("does NOT contain Phase 3 migration snippet (removed in Phase 4)", () => {
    // The migration snippet copied /data contents into the native root on first boot.
    // It is no longer needed since /data is not a supported layout.
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain('[ "$STATE" != "/data" ]');
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain("/data/openclaw.json");
    expect(OPENCLAW_STATE_ROOT_PREP_SNIPPET).not.toContain("Phase 3 migration");
  });
});

describe("FLY_SIDECAR_CMD", () => {
  it("is a three-element tuple [sh, -lc, <script>]", () => {
    expect(FLY_SIDECAR_CMD[0]).toBe("sh");
    expect(FLY_SIDECAR_CMD[1]).toBe("-lc");
    expect(typeof FLY_SIDECAR_CMD[2]).toBe("string");
  });

  it("runs state-root prep before exec bun", () => {
    const script = FLY_SIDECAR_CMD[2];
    const prepIdx = script.indexOf("STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}");
    const bunIdx = script.indexOf("exec /usr/local/bin/bun");
    expect(prepIdx).toBeGreaterThanOrEqual(0);
    expect(bunIdx).toBeGreaterThanOrEqual(0);
    expect(prepIdx).toBeLessThan(bunIdx);
  });
});
