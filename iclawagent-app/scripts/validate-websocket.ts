import WebSocket from "ws";
import crypto from "node:crypto";
import { getEnvOrThrow } from "@iclawagent/shared";

const WS_URL = process.env.OPENCLAW_WS_URL ?? "wss://openclaw.example.com";
const TOKEN = getEnvOrThrow("OPENCLAW_GATEWAY_TOKEN");

const TIMEOUT_MS = 15_000;

interface WsMessage {
  type: "event" | "req" | "res";
  id?: string;
  event?: string;
  method?: string;
  params?: unknown;
  payload?: unknown;
  ok?: boolean;
  error?: unknown;
}

function makeId(): string {
  return crypto.randomUUID();
}

function sendReq(ws: WebSocket, method: string, params: unknown): string {
  const id = makeId();
  const msg = { type: "req", id, method, params };
  ws.send(JSON.stringify(msg));
  console.log(`  → sent ${method} (${id.slice(0, 8)})`);
  return id;
}

function waitForMessage(
  ws: WebSocket,
  predicate: (m: WsMessage) => boolean,
  label: string,
  timeoutMs = TIMEOUT_MS,
): Promise<WsMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${label}`));
    }, timeoutMs);

    function handler(data: WebSocket.Data) {
      const msg = JSON.parse(data.toString()) as WsMessage;
      if (predicate(msg)) {
        cleanup();
        resolve(msg);
      }
    }

    function cleanup() {
      clearTimeout(timer);
      ws.off("message", handler);
    }

    ws.on("message", handler);
  });
}

async function main() {
  console.log("=== OpenClaw WebSocket RPC Validation ===\n");
  console.log(`Target: ${WS_URL}`);
  const startTime = Date.now();

  // Step 1: Connect
  console.log("\n[1] Connecting to Gateway...");
  const ws = new WebSocket(WS_URL);

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WS connect timeout")), TIMEOUT_MS);
    ws.on("open", () => {
      clearTimeout(timer);
      console.log("  ✓ WebSocket connected");
      resolve();
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  // Step 2: Wait for connect.challenge
  console.log("\n[2] Waiting for connect.challenge...");
  const challenge = await waitForMessage(
    ws,
    (m) => m.type === "event" && m.event === "connect.challenge",
    "connect.challenge",
  );
  const challengePayload = challenge.payload as { nonce: string; ts: number };
  console.log(`  ✓ Received challenge (nonce: ${challengePayload.nonce.slice(0, 16)}...)`);

  // Step 3: Send connect request (operator mode, token auth, no device signing)
  console.log("\n[3] Sending connect (operator + token auth)...");
  const connectId = sendReq(ws, "connect", {
    minProtocol: 3,
    maxProtocol: 3,
    client: {
      id: "cli",
      version: "0.0.1",
      platform: "linux",
      mode: "cli",
    },
    role: "operator",
    scopes: ["operator.read", "operator.write", "operator.admin", "operator.pairing", "operator.approvals"],
    caps: [],
    commands: [],
    permissions: {},
    auth: { token: TOKEN },
    locale: "en-US",
    userAgent: "iclawagent-validator/0.0.1",
  });

  // Step 4: Wait for connect response
  const connectRes = await waitForMessage(
    ws,
    (m) => m.type === "res" && m.id === connectId,
    "connect response",
  );

  if (connectRes.ok) {
    const payload = connectRes.payload as { type: string; protocol: number };
    console.log(`  ✓ Connected! type=${payload.type} protocol=${payload.protocol}`);
  } else {
    console.error(`  ✗ Connect rejected:`, connectRes.error);
    ws.close();
    process.exit(1);
  }

  // Step 5: Send a status/health RPC call
  console.log("\n[4] Sending system-presence RPC...");
  const presenceId = sendReq(ws, "system-presence", {});
  const presenceRes = await waitForMessage(
    ws,
    (m) => m.type === "res" && m.id === presenceId,
    "system-presence response",
  );

  if (presenceRes.ok) {
    console.log(`  ✓ system-presence OK`);
  } else {
    console.log(`  ⚠ system-presence returned error (may be expected):`, presenceRes.error);
  }

  // Step 6: Send config.get to verify current config
  console.log("\n[5] Sending config.get RPC...");
  const configGetId = sendReq(ws, "config.get", {});
  const configGetRes = await waitForMessage(
    ws,
    (m) => m.type === "res" && m.id === configGetId,
    "config.get response",
  );

  if (configGetRes.ok) {
    const configPayload = configGetRes.payload as Record<string, unknown>;
    const model = (configPayload as { agents?: { defaults?: { model?: string } } })
      ?.agents?.defaults?.model;
    console.log(`  ✓ config.get OK (model: ${model ?? "unknown"})`);
  } else {
    console.log(`  ⚠ config.get error:`, configGetRes.error);
  }

  // Step 7: Send config.patch to validate write capability
  console.log("\n[6] Sending config.patch RPC (set test label)...");
  const patchId = sendReq(ws, "config.patch", {
    patch: { meta: { iclawagentPhase0Validated: true } },
  });
  const patchRes = await waitForMessage(
    ws,
    (m) => m.type === "res" && m.id === patchId,
    "config.patch response",
  );

  if (patchRes.ok) {
    console.log(`  ✓ config.patch OK`);
  } else {
    console.log(`  ⚠ config.patch error:`, patchRes.error);
  }

  const elapsed = Date.now() - startTime;
  console.log(`\n=== WebSocket RPC Validation Complete (${elapsed}ms) ===`);
  console.log("Results:");
  console.log("  [✓] WebSocket connection established");
  console.log("  [✓] connect.challenge received");
  console.log(`  [${connectRes.ok ? "✓" : "✗"}] connect handshake`);
  console.log(`  [${presenceRes.ok ? "✓" : "⚠"}] system-presence RPC`);
  console.log(`  [${configGetRes.ok ? "✓" : "⚠"}] config.get RPC`);
  console.log(`  [${patchRes.ok ? "✓" : "⚠"}] config.patch RPC`);

  ws.close();
  process.exit(connectRes.ok ? 0 : 1);
}

main().catch((err) => {
  console.error("\n✗ Validation failed:", err.message);
  process.exit(1);
});
