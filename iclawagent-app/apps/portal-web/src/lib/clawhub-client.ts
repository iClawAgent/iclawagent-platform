import { DEMO_MODE } from "./demo/config";
import { getDemoSkillDetail, searchDemoSkills } from "./demo/fixtures/clawhub";
import type {
  ClawHubSearchResult,
  ClawHubSkillDetail,
  SkillSearchEntry,
} from "@/types/clawhub";

const CLAWHUB_API = "https://clawhub.ai";
const FETCH_TIMEOUT_MS = 10_000;
const DETAIL_CONCURRENCY = 5;

export class ClawHubRateLimitError extends Error {
  retryAfter?: number;
  constructor(status: number, retryAfter?: number) {
    super(`ClawHub rate limited: ${status}`);
    this.retryAfter = retryAfter;
  }
}

async function clawHubFetch(
  url: string,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("Retry-After")) || undefined;
    throw new ClawHubRateLimitError(429, retryAfter);
  }
  return res;
}

export async function searchSkills(
  query: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<{ results: ClawHubSearchResult[] }> {
  if (DEMO_MODE) return searchDemoSkills(query, limit);

  const url = new URL("/api/v1/search", CLAWHUB_API);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("nonSuspiciousOnly", "true");
  const res = await clawHubFetch(url.toString(), signal);
  if (!res.ok) throw new Error(`ClawHub search failed: ${res.status}`);
  return res.json() as Promise<{ results: ClawHubSearchResult[] }>;
}

export async function getSkillDetail(
  slug: string,
  signal?: AbortSignal,
): Promise<ClawHubSkillDetail> {
  if (DEMO_MODE) return getDemoSkillDetail(slug);

  const res = await clawHubFetch(
    `${CLAWHUB_API}/api/v1/skills/${encodeURIComponent(slug)}`,
    signal,
  );
  if (!res.ok) throw new Error(`ClawHub detail failed: ${res.status}`);
  return res.json() as Promise<ClawHubSkillDetail>;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const batchResults = await Promise.allSettled(batch.map(fn));
    results.push(...batchResults);
  }
  return results;
}

export interface EnrichmentMeta {
  rateLimited: boolean;
  retryAfterSec?: number;
}

export async function enrichSearchResults(
  results: ClawHubSearchResult[],
  signal?: AbortSignal,
): Promise<{ entries: SkillSearchEntry[]; meta: EnrichmentMeta }> {
  const valid = results.filter((r) => r.slug);
  let rateLimited = false;
  let retryAfterSec: number | undefined;

  const details = await mapWithConcurrency(
    valid,
    DETAIL_CONCURRENCY,
    async (r) => {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return getSkillDetail(r.slug, signal);
    },
  );

  const entries = valid.map((r, i) => {
    const settled = details[i];
    const detail = settled?.status === "fulfilled" ? settled.value : null;
    if (
      settled?.status === "rejected" &&
      settled.reason instanceof ClawHubRateLimitError
    ) {
      rateLimited = true;
      retryAfterSec = settled.reason.retryAfter;
    }
    return {
      slug: r.slug,
      displayName: r.displayName ?? r.slug,
      summary: r.summary ?? "",
      score: r.score,
      updatedAt: r.updatedAt ?? 0,
      version: detail?.latestVersion?.version,
      downloads: detail?.skill.stats.downloads,
      stars: detail?.skill.stats.stars,
      installsCurrent: detail?.skill.stats.installsCurrent,
      author: detail?.owner?.handle ?? undefined,
      authorImage: detail?.owner?.image ?? undefined,
      os: detail?.metadata?.os ?? undefined,
      securityVerdict: detail?.moderation?.verdict ?? undefined,
    };
  });

  return { entries, meta: { rateLimited, retryAfterSec } };
}
