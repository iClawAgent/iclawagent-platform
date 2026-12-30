export interface ClawHubSearchResult {
  score: number;
  slug: string;
  displayName: string | null;
  summary: string | null;
  version: string | null;
  updatedAt: number | null;
}

export interface ClawHubSkillDetail {
  skill: {
    slug: string;
    displayName: string;
    summary: string | null;
    tags: Record<string, string>;
    stats: {
      comments: number;
      downloads: number;
      installsAllTime: number;
      installsCurrent: number;
      stars: number;
      versions: number;
    };
    createdAt: number;
    updatedAt: number;
  };
  latestVersion: {
    version: string;
    createdAt: number;
    changelog: string;
    license: string | null;
  } | null;
  metadata: {
    os?: string[];
    systems?: string[] | null;
  } | null;
  owner: {
    userId?: string;
    handle: string | null;
    displayName: string | null;
    image: string | null;
  } | null;
  moderation: {
    isSuspicious: boolean;
    isMalwareBlocked: boolean;
    verdict: "clean" | "suspicious" | "malicious";
  } | null;
}

export interface SkillSearchEntry {
  slug: string;
  displayName: string;
  summary: string;
  score: number;
  updatedAt: number;
  version?: string;
  downloads?: number;
  stars?: number;
  installsCurrent?: number;
  author?: string;
  authorImage?: string;
  os?: string[];
  securityVerdict?: "clean" | "suspicious" | "malicious";
}
