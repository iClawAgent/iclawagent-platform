import { getProvisioner } from "../packages/orchestrator/src/providers/index.js";

async function main() {
  const projectId = process.argv[2];
  const envId = process.argv[3];
  const serviceId = process.argv[4];
  const cmd = process.argv.slice(5);

  if (!projectId || !envId || !serviceId || cmd.length === 0) {
    console.error("Usage: npx tsx zeabur-exec.ts <projectId> <envId> <serviceId> <command...>");
    console.error("Example: npx tsx zeabur-exec.ts <projectId> <envId> <serviceId> sh -c 'ls -la'");
    process.exit(1);
  }

  const provisioner = getProvisioner("zeabur", {
    zeaburProjectId: projectId,
    zeaburEnvironmentId: envId,
  });

  console.log(`Executing on Zeabur service ${serviceId}: ${cmd.join(" ")}`);
  const result = await provisioner.exec(serviceId, cmd, 30);
  
  console.log("Exit Code:", result.exitCode);
  if (result.stdout) console.log("Stdout:\n" + result.stdout);
  if (result.stderr) console.log("Stderr:\n" + result.stderr);
}

main().catch(console.error);
