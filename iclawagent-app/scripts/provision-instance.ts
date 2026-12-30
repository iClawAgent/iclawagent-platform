/**
 * Current CLI entry point for manual provisioning (`pnpm provision <memberId>`).
 * Delegates to the Orchestrator's provisionInstance (Zeabur provider by default).
 */
import { provisionInstance } from "../packages/orchestrator/src/services/provision.js";
import type { InfraProvider } from "@iclawagent/shared";

async function main() {
  const memberId = process.argv[2];
  const provider = (process.argv[3] as InfraProvider) || "zeabur";
  const region = process.argv[4] || "hetzner-hil";

  if (!memberId) {
    console.error("Usage: npx tsx provision-instance.ts <memberId> [provider] [region]");
    process.exit(1);
  }

  try {
    const result = await provisionInstance({
      memberId,
      provider,
      region,
    });
    console.log("Provisioned successfully:", result);
  } catch (err) {
    console.error("Failed:", err);
  }
}

main();
