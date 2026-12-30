import type {
  DeviceCodeStartResponse,
  DeviceCodePollResponse,
} from "@iclawagent/shared";

let _baseUrl: string | undefined;
let _token: string | undefined;

function getBaseUrl(): string {
  if (!_baseUrl) {
    _baseUrl = process.env.PORTAL_API_INTERNAL_URL;
    if (!_baseUrl) throw new Error("PORTAL_API_INTERNAL_URL not configured");
  }
  // Remove trailing slash if present
  return _baseUrl.endsWith("/") ? _baseUrl.slice(0, -1) : _baseUrl;
}

function getToken(): string {
  if (!_token) {
    _token = process.env.INTERNAL_SERVICE_TOKEN;
    if (!_token) throw new Error("INTERNAL_SERVICE_TOKEN not configured");
  }
  return _token;
}

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${getToken()}`,
    "Content-Type": "application/json",
  };
}

async function portalFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const url = `${getBaseUrl()}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: { ...headers(), ...init?.headers },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`portal-api ${res.status}: ${body}`);
  }

  return res.json() as Promise<T>;
}

export async function deviceStart(
  memberId: string,
): Promise<DeviceCodeStartResponse> {
  return portalFetch<DeviceCodeStartResponse>(
    "/internal/codex-oauth/device-start",
    {
      method: "POST",
      body: JSON.stringify({ memberId }),
    },
  );
}

export async function devicePoll(
  memberId: string,
): Promise<DeviceCodePollResponse> {
  return portalFetch<DeviceCodePollResponse>(
    `/internal/codex-oauth/device-poll?memberId=${encodeURIComponent(memberId)}`,
  );
}
