import WebSocket from "ws";
import { buildGatewayWsUrl } from "@iclawagent/shared";

const WS_AUTH_TIMEOUT_MS = 15_000;
const RPC_TIMEOUT_MS = 30_000;

interface WsRpcConnection {
  call: (method: string, params?: unknown) => Promise<unknown>;
  close: () => void;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Connect to an OpenClaw Gateway WebSocket RPC endpoint and authenticate.
 *
 * Protocol (from openclaw-websocket-rpc spec):
 *   ← connect.challenge { nonce }
 *   → connect { auth: { token }, challengeResponse }
 *   ← connect.ok
 */
export function connectWsRpc(
  machineId: string,
  gatewayToken: string,
  appName?: string,
): Promise<WsRpcConnection> {
  const wsUrl = buildGatewayWsUrl(machineId, appName);
  return connectWsRpcDirect(wsUrl, gatewayToken);
}

export function connectWsRpcDirect(
  wsUrl: string,
  gatewayToken: string,
): Promise<WsRpcConnection> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let authenticated = false;
    let rpcCounter = 0;
    const pending = new Map<string, PendingRpc>();

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        ws.close();
        reject(new Error("WS auth timeout"));
      }
    }, WS_AUTH_TIMEOUT_MS);

    ws.on("open", () => {
      // Wait for server's challenge message
    });

    ws.on("message", (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      // Handle auth handshake (challenge → connect → ok)
      if (isConnectChallenge(msg)) {
        const nonce = (msg.data as Record<string, unknown>)?.nonce ?? "";
        ws.send(
          JSON.stringify({
            type: "connect",
            auth: { token: gatewayToken },
            challengeResponse: nonce,
            clientId: "orchestrator",
            clientMode: "backend",
          }),
        );
        return;
      }

      if (isConnectOk(msg)) {
        authenticated = true;
        clearTimeout(authTimer);
        resolve({ call, close: () => ws.close() });
        return;
      }

      // Handle RPC responses
      if (msg.type === "response" && typeof msg.id === "string") {
        const handler = pending.get(msg.id);
        if (handler) {
          pending.delete(msg.id);
          clearTimeout(handler.timer);
          if (msg.error) {
            const errObj = msg.error as Record<string, unknown>;
            handler.reject(
              new Error(String(errObj.message ?? "RPC error")),
            );
          } else {
            handler.resolve(msg.result);
          }
        }
      }
    });

    ws.on("error", (err) => {
      clearTimeout(authTimer);
      reject(err);
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      for (const h of pending.values()) {
        clearTimeout(h.timer);
        h.reject(new Error("WebSocket closed"));
      }
      pending.clear();
      if (!authenticated) {
        reject(new Error("WebSocket closed before auth"));
      }
    });

    function call(method: string, params?: unknown): Promise<unknown> {
      return new Promise((res, rej) => {
        const id = `rpc-${++rpcCounter}-${Date.now()}`;
        const timer = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            rej(new Error(`RPC timeout: ${method}`));
          }
        }, RPC_TIMEOUT_MS);
        pending.set(id, { resolve: res, reject: rej, timer });
        ws.send(
          JSON.stringify({ type: "request", id, method, params }),
        );
      });
    }
  });
}

function isConnectChallenge(msg: Record<string, unknown>): boolean {
  return (
    (msg.type === "event" && msg.event === "connect.challenge") ||
    msg.method === "connect.challenge" ||
    msg.method === "auth.challenge"
  );
}

function isConnectOk(msg: Record<string, unknown>): boolean {
  return (
    (msg.type === "event" && msg.event === "connect.ok") ||
    msg.method === "connect.ok" ||
    msg.method === "auth.success"
  );
}

/**
 * One-shot helper: connect, run an RPC method, then disconnect.
 */
export async function rpcCall(
  machineId: string,
  gatewayToken: string,
  method: string,
  params?: unknown,
  appName?: string,
): Promise<unknown> {
  const conn = await connectWsRpc(machineId, gatewayToken, appName);
  try {
    return await conn.call(method, params);
  } finally {
    conn.close();
  }
}
