import type {
  OpenclawConfigContentResponse,
  WorkspaceFileCategory,
  WorkspaceFileContentResponse,
  WorkspaceFileListResponse,
} from "@iclawagent/shared";

interface DemoFile {
  path: string;
  category: WorkspaceFileCategory;
  modifiedAt: string;
  needsReload: boolean;
  content: string;
}

const SKILL_PATH = /^skills\/([^/]+)\/SKILL\.md$/;

const DEMO_FILES: DemoFile[] = [
  {
    path: "AGENTS.md",
    category: "core",
    modifiedAt: "2026-06-18T07:20:00.000Z",
    needsReload: true,
    content: `# Working agreement

- Answer in the language the message was written in.
- Keep replies under 200 words unless asked for detail.
- Ask before sending anything outside the team.
- Save decisions to MEMORY.md with the date.
`,
  },
  {
    path: "SOUL.md",
    category: "core",
    modifiedAt: "2026-05-04T03:02:00.000Z",
    needsReload: true,
    content: `# Tone

Calm, direct and helpful. Lead with the answer, then the reasoning.
Say so plainly when something is unknown.
`,
  },
  {
    path: "USER.md",
    category: "core",
    modifiedAt: "2026-05-12T09:14:00.000Z",
    needsReload: true,
    content: `# About the user

- Name: Amy (sample user)
- Team: Operations
- Working hours: 09:00 to 18:00, Asia/Taipei
- Prefers short bullet points and clear next steps
`,
  },
  {
    path: "TOOLS.md",
    category: "tools",
    modifiedAt: "2026-06-10T08:55:00.000Z",
    needsReload: true,
    content: `# Tools

- \`gog\`: read the calendar, search mail, create documents
- \`meeting-notes\`: summarise a meeting into actions
- \`weekly-report\`: draft the Friday status report
`,
  },
  {
    path: "MEMORY.md",
    category: "memory",
    modifiedAt: "2026-06-22T01:12:00.000Z",
    needsReload: true,
    content: `# Memory

- 2026-06-09: Weekly report goes out every Friday at 16:00.
- 2026-06-15: Use the short template for vendor follow-ups.
- 2026-06-22: Team offsite planning notes live in the shared drive.
`,
  },
  {
    path: "skills/meeting-notes/SKILL.md",
    category: "skill",
    modifiedAt: "2026-06-02T04:30:00.000Z",
    needsReload: false,
    content: `# meeting-notes

Turn raw notes into three sections:

1. Decisions
2. Actions, each with an owner and a due date
3. Open questions
`,
  },
  {
    path: "skills/weekly-report/SKILL.md",
    category: "skill",
    modifiedAt: "2026-06-05T04:30:00.000Z",
    needsReload: false,
    content: `# weekly-report

Collect this week's entries from MEMORY.md and group them as
Done, In progress and Blocked. Keep it to one page.
`,
  },
];

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function displayName(path: string): string {
  return path.replace(/^skills\//, "");
}

export const demoWorkspaceFiles: WorkspaceFileListResponse = {
  workspaceDir: "/data/workspace",
  files: DEMO_FILES.map(({ content, ...file }) => ({
    ...file,
    name: displayName(file.path),
    sizeBytes: byteLength(content),
  })),
};

function toContent(file: DemoFile | undefined): WorkspaceFileContentResponse | undefined {
  if (!file) return undefined;
  return {
    name: displayName(file.path),
    content: file.content,
    sizeBytes: byteLength(file.content),
    modifiedAt: file.modifiedAt,
    tooLarge: false,
    needsReload: file.needsReload,
  };
}

export function readDemoWorkspaceFile(name: string) {
  return toContent(DEMO_FILES.find((file) => file.path === name));
}

export function readDemoSkill(slug: string) {
  return toContent(DEMO_FILES.find((file) => SKILL_PATH.exec(file.path)?.[1] === slug));
}

const CONFIG_CONTENT = JSON.stringify(
  {
    agents: {
      defaults: {
        model: { primary: "openai/gpt-4o-mini" },
        workspace: "/data/workspace",
      },
    },
    channels: { telegram: { enabled: true } },
    gateway: { mode: "local", auth: { token: "[redacted]" } },
  },
  null,
  2,
);

export const demoOpenclawConfig: OpenclawConfigContentResponse = {
  content: CONFIG_CONTENT,
  sizeBytes: byteLength(CONFIG_CONTENT),
  modifiedAt: "2026-06-18T07:20:00.000Z",
  tooLarge: false,
  configHash: "demo-config-hash",
  redactedPaths: ["gateway.auth.token"],
  redactionPlaceholder: "[redacted]",
};
