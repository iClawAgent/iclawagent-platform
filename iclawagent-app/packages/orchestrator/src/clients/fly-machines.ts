import {
  FLY_MACHINES_API_BASE,
  getFlyApiHeaders,
  type FlyMachine,
  type FlyMachineConfig,
  type MachineState,
} from "@iclawagent/shared";

export class FlyMachinesClient {
  private baseUrl: string;
  private headers: Record<string, string>;

  constructor(
    private appName: string,
    flyToken?: string,
  ) {
    this.baseUrl = `${FLY_MACHINES_API_BASE}/apps/${appName}/machines`;
    this.headers = getFlyApiHeaders(flyToken);
  }

  async list(): Promise<FlyMachine[]> {
    const res = await fetch(this.baseUrl, { headers: this.headers });
    if (!res.ok)
      throw new Error(`list machines: ${res.status} ${await res.text()}`);
    return (await res.json()) as FlyMachine[];
  }

  async get(machineId: string): Promise<FlyMachine> {
    const res = await fetch(`${this.baseUrl}/${machineId}`, {
      headers: this.headers,
    });
    if (!res.ok)
      throw new Error(
        `get machine ${machineId}: ${res.status} ${await res.text()}`,
      );
    return (await res.json()) as FlyMachine;
  }

  async create(params: {
    name?: string;
    region: string;
    config: Partial<FlyMachineConfig>;
  }): Promise<FlyMachine> {
    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify(params),
    });
    if (!res.ok)
      throw new Error(`create machine: ${res.status} ${await res.text()}`);
    return (await res.json()) as FlyMachine;
  }

  async update(
    machineId: string,
    config: Partial<FlyMachineConfig>,
  ): Promise<FlyMachine> {
    const res = await fetch(`${this.baseUrl}/${machineId}`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({ config }),
    });
    if (!res.ok)
      throw new Error(
        `update machine ${machineId}: ${res.status} ${await res.text()}`,
      );
    return (await res.json()) as FlyMachine;
  }

  async start(machineId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/${machineId}/start`, {
      method: "POST",
      headers: this.headers,
    });
    if (!res.ok)
      throw new Error(
        `start machine ${machineId}: ${res.status} ${await res.text()}`,
      );
  }

  async stop(machineId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/${machineId}/stop`, {
      method: "POST",
      headers: this.headers,
    });
    if (!res.ok)
      throw new Error(
        `stop machine ${machineId}: ${res.status} ${await res.text()}`,
      );
  }

  async destroy(machineId: string, force = false): Promise<void> {
    const url = new URL(`${this.baseUrl}/${machineId}`);
    if (force) url.searchParams.set("force", "true");
    const res = await fetch(url, {
      method: "DELETE",
      headers: this.headers,
    });
    if (!res.ok)
      throw new Error(
        `destroy machine ${machineId}: ${res.status} ${await res.text()}`,
      );
  }

  async exec(
    machineId: string,
    command: string[],
    timeout = 30,
  ): Promise<{ stdout: string; stderr: string; exit_code: number }> {
    const res = await fetch(`${this.baseUrl}/${machineId}/exec`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({ cmd: command.join(" "), timeout }),
    });
    if (!res.ok)
      throw new Error(
        `exec on ${machineId}: ${res.status} ${await res.text()}`,
      );
    return (await res.json()) as {
      stdout: string;
      stderr: string;
      exit_code: number;
    };
  }

  async waitForState(
    machineId: string,
    targetState: MachineState,
    timeoutMs = 60_000,
  ): Promise<FlyMachine> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const machine = await this.get(machineId);
      if (machine.state === targetState) return machine;
      await new Promise((r) => setTimeout(r, 2_000));
    }
    throw new Error(
      `machine ${machineId} did not reach '${targetState}' within ${timeoutMs}ms`,
    );
  }
}
