import { destroyInstance } from "../packages/orchestrator/src/services/lifecycle.js";

async function main() {
  const instanceId = process.argv[2];
  if (!instanceId) {
    console.error("Usage: npx tsx delete-instance.ts <instanceId>");
    process.exit(1);
  }

  try {
    await destroyInstance(instanceId);
    console.log("Destroyed successfully");
  } catch (err) {
    console.error("Failed:", err);
  }
}

main();
