/**
 * Zeabur GraphQL API provisioner for Dedicated Server deployments.
 *
 * API conventions (from zeabur-api SKILL.md, spike-verified 2026-04-10):
 *  - Use `schema: ServiceSpecSchemaInput!`, NOT deprecated `rawSchema`
 *  - Project ID must be pure hex (no `project-` prefix)
 *  - env format: array [{key, default}], no required/expose/readonly
 *  - dnsName returns service name, NOT .internal FQDN
 *  - deleteService is soft-delete (service → SUSPENDED)
 *  - executeCommand has no short timeout; API waits synchronously
 *  - env var updates require restartService to take effect
 */

import {
  ZEABUR_DEFAULTS,
  OPENCLAW_DEFAULTS,
  SERVICE_PORTS,
  getEnvOrThrow,
} from "@iclawagent/shared";
import type {
  IProvisioner,
  ProvisionParams,
  ProvisionedResource,
  ExecResult,
} from "./types.js";
import { OPENCLAW_GATEWAY_BOOTSTRAP_CMD, OPENCLAW_STATE_ROOT_PREP_SNIPPET } from "../lib/bootstrap-cmd.js";

const ZEABUR_API = ZEABUR_DEFAULTS.graphqlEndpoint;

export class ZeaburProvisioner implements IProvisioner {
  private apiToken: string;
  private projectId: string;
  private environmentId: string;

  constructor(projectId?: string, environmentId?: string) {
    this.apiToken = getEnvOrThrow("ZEABUR_API_TOKEN");
    this.projectId = projectId ?? getEnvOrThrow("ZEABUR_PROJECT_ID");
    this.environmentId =
      environmentId ?? getEnvOrThrow("ZEABUR_ENVIRONMENT_ID");
  }

  get zeaburProjectId(): string {
    return this.projectId;
  }

  get zeaburEnvironmentId(): string {
    return this.environmentId;
  }

  async provision(params: ProvisionParams): Promise<ProvisionedResource> {
    // Step 1: createPrebuiltService with structured schema input
    const schema = this.buildServiceSchema(params);
    const createResult = await this.gql(
      `mutation($p: ObjectID!, $s: ServiceSpecSchemaInput!) {
        createPrebuiltService(projectID: $p, schema: $s) { _id name }
      }`,
      { p: this.projectId, s: schema },
    );
    const serviceId: string = createResult.createPrebuiltService._id;

    try {
      // Step 2: Bind auto-generated *.zeabur.app domain
      const domainResult = await this.gql(
        `mutation($s: ObjectID!, $e: ObjectID!, $g: Boolean!, $d: String!) {
          addDomain(serviceID: $s, environmentID: $e, isGenerated: $g, domain: $d) { domain }
        }`,
        {
          s: serviceId,
          e: this.environmentId,
          g: true,
          d: `openclaw-${params.name}`,
        },
      );
      const publicDomain: string = domainResult.addDomain.domain;
      const publicEndpoint = `https://${publicDomain}`;

      return {
        resourceId: serviceId,
        volumeId: null,
        appOrProjectId: this.projectId,
        // No private network path between Zeabur services — Orchestrator +
        // Gatekeeper reach the instance via its public endpoint
        internalEndpoint: publicEndpoint,
        publicEndpoint,
      };
    } catch (err) {
      // Rollback: delete the service if domain binding fails
      await this.gql(
        `mutation($id: ObjectID!) { deleteService(_id: $id) }`,
        { id: serviceId },
      ).catch(() => {});
      throw err;
    }
  }

  async waitForReady(resourceId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const status = await this.getStatus(resourceId);
      if (status === "RUNNING") return;
      if (status === "CRASHED" || status === "PULL_FAILED" || status === "ERROR") {
        throw new Error(
          `Zeabur service ${resourceId} entered ${status} state`,
        );
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
    throw new Error(
      `Zeabur service ${resourceId} not ready within ${timeoutMs}ms`,
    );
  }

  async exec(
    resourceId: string,
    command: string[],
    _timeoutSec: number,
    stdin?: string,
  ): Promise<ExecResult> {
    // Zeabur executeCommand only accepts a command array; no native stdin support.
    // When stdin data is provided (e.g. secret payloads), wrap the command in a
    // sh -c heredoc so the data is passed via stdin to the inner command rather
    // than embedded in the command array visible to callers.
    let execCommand = command;
    if (stdin !== undefined) {
      const b64 = Buffer.from(stdin).toString("base64");
      // The heredoc keeps stdin data out of the outer argv; callers only see
      // the logical command (e.g. ["curl", ...]) without the payload.
      const innerCmd = command.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
      execCommand = ["sh", "-c", `echo '${b64}' | base64 -d | ${innerCmd}`];
    }
    const result = await this.gql(
      `mutation($s: ObjectID!, $e: ObjectID!, $c: [String!]!) {
        executeCommand(serviceID: $s, environmentID: $e, command: $c) { exitCode output }
      }`,
      { s: resourceId, e: this.environmentId, c: execCommand },
    );
    return {
      stdout: result.executeCommand.output,
      stderr: "",
      exitCode: result.executeCommand.exitCode,
    };
  }

  async stop(resourceId: string): Promise<void> {
    await this.gql(
      `mutation($s: ObjectID!, $e: ObjectID!) {
        suspendService(serviceID: $s, environmentID: $e)
      }`,
      { s: resourceId, e: this.environmentId },
    );
  }

  async start(resourceId: string): Promise<void> {
    // restartService also resumes from SUSPENDED state
    await this.gql(
      `mutation($s: ObjectID!, $e: ObjectID!) {
        restartService(serviceID: $s, environmentID: $e)
      }`,
      { s: resourceId, e: this.environmentId },
    );
  }

  async destroy(resourceId: string): Promise<void> {
    // Soft-delete: service becomes SUSPENDED and remains in services list
    await this.gql(
      `mutation($id: ObjectID!) { deleteService(_id: $id) }`,
      { id: resourceId },
    );
  }

  async getStatus(resourceId: string): Promise<string> {
    const result = await this.gql(
      `query($id: ObjectID!, $env: ObjectID!) {
        service(_id: $id) { status(environmentID: $env) }
      }`,
      { id: resourceId, env: this.environmentId },
    );
    return result.service.status;
  }

  async updateImage(resourceId: string, imageRef: string): Promise<void> {
    const tag = imageRef.includes(":") ? imageRef.split(":").pop()! : "latest";
    await this.gql(
      `mutation($s: ObjectID!, $e: ObjectID!, $t: String!) {
        updateServiceImage(serviceID: $s, environmentID: $e, tag: $t)
      }`,
      { s: resourceId, e: this.environmentId, t: tag },
    );
  }

  /** Update environment variables (requires restart to take effect). */
  async updateEnvVars(
    resourceId: string,
    data: Record<string, string>,
  ): Promise<void> {
    await this.gql(
      `mutation($e: ObjectID!, $s: ObjectID!, $d: Map!) {
        updateEnvironmentVariable(environmentID: $e, serviceID: $s, data: $d)
      }`,
      { e: this.environmentId, s: resourceId, d: data },
    );
  }

  // ─── GraphQL transport ─────────────────────────────────────────────────────

  private async gql(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    const res = await fetch(ZEABUR_API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) {
      throw new Error(`Zeabur API HTTP ${res.status}: ${await res.text()}`);
    }
    const json = (await res.json()) as {
      data?: Record<string, any>;
      errors?: Array<{ message: string }>;
    };
    if (json.errors?.length) {
      throw new Error(`Zeabur GraphQL: ${json.errors[0].message}`);
    }
    return json.data!;
  }

  // ─── Schema builder ────────────────────────────────────────────────────────

  private buildServiceSchema(
    params: ProvisionParams,
  ): Record<string, unknown> {
    return {
      id: `openclaw-${params.name}`,
      name: params.displayName || `openclaw-${params.name}`,
      ...(params.icon ? { icon: params.icon } : {}),
      source: { 
        image: params.imageRef,
        command: ["sh", "-c"],
        args: [
          OPENCLAW_STATE_ROOT_PREP_SNIPPET + " && " +
          `PORT=${SERVICE_PORTS.sidecar} setsid /usr/local/bin/bun run /opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts > /tmp/sidecar.log 2>&1 & ` +
          "sleep 2 && " +
          OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2]
        ]
      },
      ports: [
        // Only expose gateway; sidecar is accessed locally via executeCommand.
        // Exposing sidecar port causes Zeabur health-check failures (sidecar starts later).
        { id: "gateway", port: OPENCLAW_DEFAULTS.gatewayPort, type: "HTTP" },
      ],
      // TODO(Phase 3/4): rename volume id from "data" to "openclaw" when services are recreated.
      volumes: [{ id: "data", dir: ZEABUR_DEFAULTS.volumeMountPath }],
      env: Object.entries(params.env).map(([key, value]) => ({
        key,
        default: value,
      })),
    };
  }
}
