import type { ClawHubSearchResult, ClawHubSkillDetail } from "../../../types/clawhub";

interface DemoHubSkill {
  slug: string;
  displayName: string;
  summary: string;
  version: string;
  downloads: number;
  stars: number;
}

const UPDATED_AT = Date.parse("2026-06-12T00:00:00.000Z");

const DEMO_HUB_SKILLS: DemoHubSkill[] = [
  {
    slug: "demo-calendar-brief",
    displayName: "Calendar Brief",
    summary: "Morning summary of today's meetings, with prep notes for each one.",
    version: "1.4.0",
    downloads: 1280,
    stars: 96,
  },
  {
    slug: "demo-document-summary",
    displayName: "Document Summary",
    summary: "Summarise long documents into key points, risks and next steps.",
    version: "2.1.3",
    downloads: 2140,
    stars: 173,
  },
  {
    slug: "demo-ticket-triage",
    displayName: "Ticket Triage",
    summary: "Group support tickets by topic and suggest a priority for each.",
    version: "0.9.2",
    downloads: 640,
    stars: 41,
  },
  {
    slug: "demo-meeting-actions",
    displayName: "Meeting Actions",
    summary: "Extract owners and due dates from meeting notes.",
    version: "1.0.6",
    downloads: 910,
    stars: 58,
  },
  {
    slug: "demo-release-notes",
    displayName: "Release Notes",
    summary: "Draft release notes and a summary from a list of merged changes.",
    version: "1.2.1",
    downloads: 730,
    stars: 49,
  },
];

export function searchDemoSkills(
  query: string,
  limit: number,
): { results: ClawHubSearchResult[] } {
  const needle = query.toLowerCase();
  const results = DEMO_HUB_SKILLS.filter(({ displayName, summary }) =>
    `${displayName} ${summary}`.toLowerCase().includes(needle),
  )
    .slice(0, limit)
    .map(({ slug, displayName, summary, version }) => ({
      score: 1,
      slug,
      displayName,
      summary,
      version,
      updatedAt: UPDATED_AT,
    }));
  return { results };
}

export function getDemoSkillDetail(slug: string): ClawHubSkillDetail {
  const skill = DEMO_HUB_SKILLS.find((entry) => entry.slug === slug);
  if (!skill) throw new Error("ClawHub detail failed: 404");

  return {
    skill: {
      slug: skill.slug,
      displayName: skill.displayName,
      summary: skill.summary,
      tags: { latest: skill.version },
      stats: {
        comments: 0,
        downloads: skill.downloads,
        installsAllTime: skill.downloads,
        installsCurrent: skill.downloads,
        stars: skill.stars,
        versions: 1,
      },
      createdAt: UPDATED_AT,
      updatedAt: UPDATED_AT,
    },
    latestVersion: {
      version: skill.version,
      createdAt: UPDATED_AT,
      changelog: "Sample entry",
      license: null,
    },
    metadata: null,
    owner: { handle: "example-author", displayName: "Example Author", image: null },
    moderation: { isSuspicious: false, isMalwareBlocked: false, verdict: "clean" },
  };
}
