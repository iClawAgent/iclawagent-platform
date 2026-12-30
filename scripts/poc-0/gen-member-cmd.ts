/**
 * PoC-0: print the member container start command, composed exactly like
 * ZeaburProvisioner's `source.args` (packages/orchestrator/src/providers/zeabur-provisioner.ts),
 * so the PoC runs the same bootstrap as production instead of a hand-copied string.
 *
 * Usage (from iclawagent-app/):
 *   pnpm exec tsx ../scripts/poc-0/gen-member-cmd.ts > ../scripts/poc-0/out/member-cmd.sh
 * Then copy out/member-cmd.sh to VPS-1 (/root/member-cmd.sh) for ovh-vps1/30-run-member.sh.
 */
import {
  OPENCLAW_GATEWAY_BOOTSTRAP_CMD,
  OPENCLAW_STATE_ROOT_PREP_SNIPPET,
} from "../../iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts";

// SERVICE_PORTS.sidecar in packages/shared/src/config.ts
const SIDECAR_PORT = 8080;

process.stdout.write(
  OPENCLAW_STATE_ROOT_PREP_SNIPPET +
    " && " +
    `PORT=${SIDECAR_PORT} setsid /usr/local/bin/bun run /opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts > /tmp/sidecar.log 2>&1 & ` +
    "sleep 2 && " +
    OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2] +
    "\n",
);
