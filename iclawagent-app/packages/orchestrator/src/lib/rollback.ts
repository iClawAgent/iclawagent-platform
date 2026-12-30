type RollbackFn = () => Promise<void>;

export class RollbackStack {
  private stack: Array<{ label: string; fn: RollbackFn }> = [];

  push(label: string, fn: RollbackFn): void {
    this.stack.push({ label, fn });
  }

  clear(): void {
    this.stack.length = 0;
  }

  async execute(): Promise<void> {
    const reversed = [...this.stack].reverse();
    for (const { label, fn } of reversed) {
      try {
        console.log(`[rollback] ${label}...`);
        await fn();
        console.log(`[rollback] ${label} done`);
      } catch (err) {
        console.error(`[rollback] ${label} failed:`, err);
      }
    }
    this.stack.length = 0;
  }
}
