import { ApiError } from "../api-error";
import { demoBackups } from "./fixtures/backups";
import {
  demoGatewayStatus,
  demoInstance,
  demoPlacements,
  demoRegionOptions,
} from "./fixtures/instances";
import {
  demoDevicePoll,
  demoMember,
  demoMemberConfig,
  demoSubscription,
} from "./fixtures/member";
import { demoOnboardingState } from "./fixtures/onboarding";
import { demoPairingDevices, demoPairingStatus } from "./fixtures/pairing";
import { demoGogStatus, demoSkillStatus } from "./fixtures/skills";
import { demoTelegramStatus } from "./fixtures/telegram";
import {
  demoOpenclawConfig,
  demoWorkspaceFiles,
  readDemoSkill,
  readDemoWorkspaceFile,
} from "./fixtures/workspace";

const EXACT_ROUTES = new Map<string, unknown>([
  ["/auth/me", demoMember],
  ["/members/me", demoMember],
  ["/members/me/config", demoMemberConfig],
  ["/members/me/codex-oauth/device-poll", demoDevicePoll],
  ["/subscription", demoSubscription],
  ["/instances", [demoInstance]],
  ["/instances/regions", demoRegionOptions],
  ["/portal/regions", demoPlacements],
  ["/onboarding/state", demoOnboardingState],
  ["/telegram/status", demoTelegramStatus],
  ["/skills/status", demoSkillStatus],
  ["/skills/gog/status", demoGogStatus],
  ["/workspace/files", demoWorkspaceFiles],
  ["/workspace/config", demoOpenclawConfig],
  ["/workspace/gateway-status", demoGatewayStatus],
  ["/workspace/mobile-pairing/status", demoPairingStatus],
  ["/workspace/mobile-pairing/devices", demoPairingDevices],
  ["/backups", demoBackups],
]);

/** Checked after the exact routes; the capture group is one path segment. */
const PATTERN_ROUTES: { pattern: RegExp; resolve: (param: string) => unknown }[] = [
  {
    pattern: /^\/instances\/([^/]+)$/,
    resolve: (id) => (id === demoInstance.id ? demoInstance : undefined),
  },
  {
    pattern: /^\/backups\/([^/]+)$/,
    resolve: (id) => demoBackups.backups.find((backup) => backup.id === id),
  },
  { pattern: /^\/workspace\/files\/([^/]+)$/, resolve: readDemoWorkspaceFile },
  { pattern: /^\/workspace\/skills\/([^/]+)$/, resolve: readDemoSkill },
];

function findFixture(path: string): unknown {
  const pathname = path.split("?")[0];
  if (EXACT_ROUTES.has(pathname)) return EXACT_ROUTES.get(pathname);

  for (const { pattern, resolve } of PATTERN_ROUTES) {
    const match = pattern.exec(pathname);
    if (match) return resolve(decodeURIComponent(match[1]));
  }
  return undefined;
}

/**
 * Demo-mode replacement for `request()` in `lib/api.ts`. Never touches the
 * network: reads come from fixtures, everything else is rejected.
 */
export async function demoRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if ((options.method ?? "GET").toUpperCase() !== "GET") {
    throw new ApiError(403, "demo_disabled");
  }

  const fixture = findFixture(path);
  if (fixture === undefined) {
    throw new ApiError(404, "demo_no_fixture", `No demo fixture for ${path}`);
  }
  return fixture as T;
}
