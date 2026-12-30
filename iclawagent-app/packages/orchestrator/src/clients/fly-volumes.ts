import {
  FLY_MACHINES_API_BASE,
  getFlyApiHeaders,
  type FlyVolume,
} from "@iclawagent/shared";

export class FlyVolumesClient {
  private baseUrl: string;
  private headers: Record<string, string>;

  constructor(
    private appName: string,
    flyToken?: string,
  ) {
    this.baseUrl = `${FLY_MACHINES_API_BASE}/apps/${appName}/volumes`;
    this.headers = getFlyApiHeaders(flyToken);
  }

  async list(): Promise<FlyVolume[]> {
    const res = await fetch(this.baseUrl, { headers: this.headers });
    if (!res.ok)
      throw new Error(`list volumes: ${res.status} ${await res.text()}`);
    return (await res.json()) as FlyVolume[];
  }

  async get(volumeId: string): Promise<FlyVolume> {
    const res = await fetch(`${this.baseUrl}/${volumeId}`, {
      headers: this.headers,
    });
    if (!res.ok)
      throw new Error(
        `get volume ${volumeId}: ${res.status} ${await res.text()}`,
      );
    return (await res.json()) as FlyVolume;
  }

  async create(params: {
    name: string;
    region: string;
    size_gb: number;
    encrypted?: boolean;
  }): Promise<FlyVolume> {
    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({
        name: params.name,
        region: params.region,
        size_gb: params.size_gb,
        encrypted: params.encrypted ?? true,
      }),
    });
    if (!res.ok)
      throw new Error(`create volume: ${res.status} ${await res.text()}`);
    return (await res.json()) as FlyVolume;
  }

  async destroy(volumeId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/${volumeId}`, {
      method: "DELETE",
      headers: this.headers,
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(
        `destroy volume ${volumeId}: ${res.status} ${await res.text()}`,
      );
    }
  }
}
