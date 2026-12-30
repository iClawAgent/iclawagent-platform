"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  Download,
  Star,
  Loader2,
  AlertTriangle,
  Trash2,
  ToggleLeft,
  ToggleRight,
  PackagePlus,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";
import { api, ApiError } from "@/lib/api";
import {
  searchSkills,
  enrichSearchResults,
  type EnrichmentMeta,
} from "@/lib/clawhub-client";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import type { SkillSearchEntry } from "@/types/clawhub";
import type { SkillStatusEntry } from "@iclawagent/shared";

// ---------------------------------------------------------------------------
// Search card
// ---------------------------------------------------------------------------

type InstallState = "idle" | "installing" | "success" | "error";

interface SearchSkillCardProps {
  skill: SkillSearchEntry;
  installState: InstallState;
  onInstall: (slug: string) => void;
}

function SearchSkillCard({
  skill,
  installState,
  onInstall,
}: SearchSkillCardProps) {
  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate text-base">
              {skill.displayName}
            </CardTitle>
            {skill.author && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                by {skill.author}
              </p>
            )}
          </div>
          {skill.version && (
            <Badge variant="secondary" className="shrink-0 text-xs">
              v{skill.version}
            </Badge>
          )}
        </div>
        <CardDescription className="line-clamp-2 text-sm">
          {skill.summary || "No description"}
        </CardDescription>
      </CardHeader>
      <CardContent className="mt-auto pt-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            {skill.downloads !== undefined && (
              <span className="flex items-center gap-1">
                <Download className="h-3 w-3" />
                {skill.downloads.toLocaleString()}
              </span>
            )}
            {skill.stars !== undefined && (
              <span className="flex items-center gap-1">
                <Star className="h-3 w-3" />
                {skill.stars.toLocaleString()}
              </span>
            )}
            {skill.securityVerdict && skill.securityVerdict !== "clean" && (
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3 w-3" />
                {skill.securityVerdict}
              </span>
            )}
          </div>
          <Button
            size="sm"
            disabled={installState === "installing"}
            variant={installState === "success" ? "secondary" : "default"}
            onClick={() => onInstall(skill.slug)}
            {...demoDisabledProps()}
          >
            {installState === "installing" && (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            )}
            {installState === "idle" && "Install"}
            {installState === "installing" && "Installing..."}
            {installState === "success" && "Installed"}
            {installState === "error" && "Retry"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Installed skill row
// ---------------------------------------------------------------------------

interface InstalledSkillRowProps {
  skill: SkillStatusEntry;
  togglingKey: string | null;
  removingKey: string | null;
  depInstallingKey: string | null;
  onToggle: (name: string, enabled: boolean) => void;
  onRemove: (name: string) => void;
  onDepInstall: (name: string, installId: string) => void;
}

function InstalledSkillRow({
  skill,
  togglingKey,
  removingKey,
  depInstallingKey,
  onToggle,
  onRemove,
  onDepInstall,
}: InstalledSkillRowProps) {
  const isToggling = togglingKey === skill.name;
  const isRemoving = removingKey === skill.name;

  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm text-foreground">
            {skill.name}
          </span>
          {skill.eligible ? (
            skill.enabled === false ? (
              <Badge variant="secondary">disabled</Badge>
            ) : (
              <Badge
                variant="default"
                className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300"
              >
                enabled
              </Badge>
            )
          ) : (
            <Badge
              variant="secondary"
              className="bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300"
            >
              missing deps
            </Badge>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {skill.description}
        </p>
        {skill.missing &&
          (skill.missing.bins?.length ||
            skill.missing.env?.length ||
            skill.missing.config?.length) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {skill.missing.bins?.map((b) => (
                <Badge key={b} variant="outline" className="text-[10px]">
                  bin: {b}
                </Badge>
              ))}
              {skill.missing.env?.map((e) => (
                <Badge key={e} variant="outline" className="text-[10px]">
                  env: {e}
                </Badge>
              ))}
            </div>
          )}
      </div>
      <div className="ml-4 flex shrink-0 items-center gap-2">
        {skill.install && skill.install.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={depInstallingKey === skill.name}
            onClick={() =>
              onDepInstall(skill.name, skill.install![0].id)
            }
            {...demoDisabledProps()}
          >
            {depInstallingKey === skill.name ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <PackagePlus className="mr-1 h-3 w-3" />
            )}
            Deps
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={isToggling}
          onClick={() => onToggle(skill.name, skill.enabled === false)}
          title={skill.enabled === false ? "Enable" : "Disable"}
          {...demoDisabledProps()}
        >
          {isToggling ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : skill.enabled === false ? (
            <ToggleLeft className="h-4 w-4 text-slate-400" />
          ) : (
            <ToggleRight className="h-4 w-4 text-emerald-600" />
          )}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={isRemoving}
          onClick={() => onRemove(skill.name)}
          className="text-red-500 hover:text-red-700 dark:text-red-400"
          title="Remove"
          {...demoDisabledProps()}
        >
          {isRemoving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function SkillsPage() {
  // Search state
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SkillSearchEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [enrichMeta, setEnrichMeta] = useState<EnrichmentMeta | null>(null);
  const [installStates, setInstallStates] = useState<
    Record<string, InstallState>
  >({});

  // Installed skills state
  const [installedSkills, setInstalledSkills] = useState<SkillStatusEntry[]>(
    [],
  );
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [installedError, setInstalledError] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [depInstallingKey, setDepInstallingKey] = useState<string | null>(null);

  // Toast
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Confirm dialog
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // ─── Load installed skills ──────────────────────────────────────────────
  const loadInstalledSkills = useCallback(async () => {
    setLoadingInstalled(true);
    setInstalledError(null);
    try {
      const status = await api.skills.status();
      const userInstalled = (status.skills ?? []).filter(
        (s) => s.eligible || s.source !== "openclaw-bundled",
      );
      setInstalledSkills(userInstalled);
    } catch (err) {
      if (err instanceof ApiError && err.code === "no_running_instance") {
        setInstalledError("Start your AI instance to view installed skills.");
      } else {
        setInstalledError("Failed to load installed skills.");
      }
    } finally {
      setLoadingInstalled(false);
    }
  }, []);

  useEffect(() => {
    loadInstalledSkills();
  }, [loadInstalledSkills]);

  // ─── Search ─────────────────────────────────────────────────────────────
  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      setSearchError(null);
      setEnrichMeta(null);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSearching(true);
    setSearchError(null);
    setEnrichMeta(null);

    try {
      const { results: raw } = await searchSkills(
        q.trim(),
        10,
        controller.signal,
      );
      setResults(
        raw.map((r) => ({
          slug: r.slug,
          displayName: r.displayName ?? r.slug,
          summary: r.summary ?? "",
          score: r.score,
          updatedAt: r.updatedAt ?? 0,
        })),
      );

      const { entries, meta } = await enrichSearchResults(
        raw,
        controller.signal,
      );
      setResults(entries);
      setEnrichMeta(meta);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setSearchError(err instanceof Error ? err.message : "Search failed");
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  // ─── Install from search ────────────────────────────────────────────────
  async function handleInstall(slug: string) {
    setInstallStates((prev) => ({ ...prev, [slug]: "installing" }));
    setToast(null);
    try {
      const result = await api.skills.install(slug);
      setInstallStates((prev) => ({ ...prev, [slug]: "success" }));
      setToast({
        type: "success",
        text: result.message || `${slug} installed`,
      });
      loadInstalledSkills();
    } catch (err) {
      setInstallStates((prev) => ({ ...prev, [slug]: "error" }));
      const message =
        err instanceof ApiError
          ? err.code === "no_running_instance"
            ? "Please start your AI instance first"
            : err.message
          : "Install failed";
      setToast({ type: "error", text: message });
    }
  }

  // ─── Toggle enable/disable ──────────────────────────────────────────────
  async function handleToggle(skillKey: string, enabled: boolean) {
    setTogglingKey(skillKey);
    setInstalledSkills((prev) =>
      prev.map((s) => (s.name === skillKey ? { ...s, enabled } : s)),
    );
    try {
      await api.skills.update({ skillKey, enabled });
    } catch {
      setInstalledSkills((prev) =>
        prev.map((s) => (s.name === skillKey ? { ...s, enabled: !enabled } : s)),
      );
      setToast({ type: "error", text: `Failed to toggle ${skillKey}` });
    } finally {
      setTogglingKey(null);
    }
  }

  // ─── Remove ─────────────────────────────────────────────────────────────
  async function handleRemoveConfirmed() {
    const slug = confirmRemove;
    if (!slug) return;
    setConfirmRemove(null);
    setRemovingKey(slug);
    try {
      await api.skills.uninstall(slug);
      setToast({ type: "success", text: `${slug} removed` });
      loadInstalledSkills();
    } catch {
      setToast({ type: "error", text: `Failed to remove ${slug}` });
    } finally {
      setRemovingKey(null);
    }
  }

  // ─── Dep install ────────────────────────────────────────────────────────
  async function handleDepInstall(name: string, installId: string) {
    setDepInstallingKey(name);
    try {
      const result = await api.skills.depInstall({ name, installId });
      setToast({
        type: result.ok ? "success" : "error",
        text: result.message,
      });
      loadInstalledSkills();
    } catch {
      setToast({ type: "error", text: `Dependency install failed for ${name}` });
    } finally {
      setDepInstallingKey(null);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Skills"
        description="Search and install skills from ClawHub to extend your AI agent."
      />

      {toast && (
        <div
          className={`rounded-lg px-4 py-3 text-sm ${
            toast.type === "success"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300"
              : "bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-300"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* ─── Installed Skills ────────────────────────────────────────────── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Installed Skills</CardTitle>
            <CardDescription>
              Skills deployed on your running instance.
            </CardDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={loadInstalledSkills}
            disabled={loadingInstalled}
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingInstalled ? "animate-spin" : ""}`}
            />
          </Button>
        </CardHeader>
        <CardContent>
          {loadingInstalled && installedSkills.length === 0 && (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading...
            </div>
          )}
          {installedError && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {installedError}
            </p>
          )}
          {!loadingInstalled &&
            !installedError &&
            installedSkills.length === 0 && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No skills installed yet. Search below to get started.
              </p>
            )}
          {installedSkills.length > 0 && (
            <div className="space-y-2">
              {installedSkills.map((skill) => (
                <InstalledSkillRow
                  key={skill.name}
                  skill={skill}
                  togglingKey={togglingKey}
                  removingKey={removingKey}
                  depInstallingKey={depInstallingKey}
                  onToggle={handleToggle}
                  onRemove={(name) => setConfirmRemove(name)}
                  onDepInstall={handleDepInstall}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── Search ClawHub ──────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Search ClawHub</CardTitle>
          <CardDescription>
            Find skills by keyword. Results come directly from the ClawHub
            registry.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                placeholder={DEMO_MODE ? "Search sample skills, e.g. summary" : "Search skills..."}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") doSearch(query);
                }}
                className="pl-9"
              />
            </div>
            <Button
              onClick={() => doSearch(query)}
              disabled={searching || !query.trim()}
            >
              {searching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Search"
              )}
            </Button>
          </div>

          {enrichMeta?.rateLimited && (
            <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
              Some detail data is temporarily unavailable due to rate limiting.
            </p>
          )}

          {searchError && (
            <p className="mt-4 text-sm text-red-600 dark:text-red-400">
              {searchError}
            </p>
          )}

          {results.length > 0 && (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {results.map((skill) => (
                <SearchSkillCard
                  key={skill.slug}
                  skill={skill}
                  installState={installStates[skill.slug] ?? "idle"}
                  onInstall={handleInstall}
                />
              ))}
            </div>
          )}

          {!searching &&
            query.trim() &&
            results.length === 0 &&
            !searchError && (
              <p className="mt-6 text-center text-sm text-muted-foreground">
                No skills found for &ldquo;{query}&rdquo;
              </p>
            )}
        </CardContent>
      </Card>

      {/* ─── Confirm Remove Dialog ───────────────────────────────────────── */}
      <Dialog
        open={confirmRemove !== null}
        onOpenChange={(open) => !open && setConfirmRemove(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove skill</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove{" "}
              <strong>{confirmRemove}</strong>? This will delete the skill
              content from your workspace.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmRemove(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleRemoveConfirmed}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
