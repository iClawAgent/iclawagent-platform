"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  RefreshCw,
  Save,
  FileText,
  AlertTriangle,
  ArrowRight,
  Info,
  Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { InstanceCard } from "@/components/instance-card";
import { api, ApiError } from "@/lib/api";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import type {
  WorkspaceFileInfo,
  PortalInstanceResponse,
  WorkspaceFileCategory,
} from "@iclawagent/shared";

const CONFIG_SENTINEL = "__openclaw_config__";

const CATEGORY_LABELS: Record<WorkspaceFileCategory, string> = {
  core: "Core",
  tools: "Tools & Workflow",
  memory: "Memory",
  skill: "Skills",
  boot: "Bootstrap",
};

const CATEGORY_ORDER: WorkspaceFileCategory[] = [
  "core",
  "tools",
  "memory",
  "skill",
  "boot",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function isSkillPath(filePath: string): boolean {
  return filePath.startsWith("skills/");
}

function extractSlug(filePath: string): string {
  return filePath.split("/")[1];
}

function validateJson(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Invalid JSON";
  }
}

export default function WorkspacePage() {
  const [files, setFiles] = useState<WorkspaceFileInfo[]>([]);
  const [instances, setInstances] = useState<PortalInstanceResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [originalContent, setOriginalContent] = useState("");
  const [fileLoading, setFileLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const [fileMeta, setFileMeta] = useState<{
    sizeBytes: number;
    modifiedAt: string;
    needsReload: boolean;
  } | null>(null);
  const [configHash, setConfigHash] = useState<string | null>(null);
  const [pendingReload, setPendingReload] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [confirmSwitchOpen, setConfirmSwitchOpen] = useState(false);
  const pendingSwitchRef = useRef<string | null>(null);
  const [instanceActionLoading, setInstanceActionLoading] = useState<string | null>(null);

  const isDirty = editorContent !== originalContent;
  const isConfig = selectedFile === CONFIG_SENTINEL;
  const isRunning = instances.some((i) => i.status === "running");
  const selectedDisplayName = isConfig
    ? "openclaw.json"
    : (files.find((f) => f.path === selectedFile)?.name ?? selectedFile);

  // ─── Data loading ──────────────────────────────────────────────────────────

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inst, fileList] = await Promise.all([
        api.instances.list().catch(() => [] as PortalInstanceResponse[]),
        api.workspace.files().catch((err) => {
          if (err instanceof ApiError && err.status === 409) return null;
          throw err;
        }),
      ]);
      setInstances(inst);
      if (fileList) {
        setFiles(fileList.files);
      }
    } catch {
      setError("Failed to load workspace data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  // ─── File / Config loading ──────────────────────────────────────────────────

  const loadConfig = useCallback(async (options?: { afterSave?: boolean }) => {
    setFileLoading(true);
    setError(null);
    setJsonError(null);
    try {
      const result = await api.workspace.configRead();
      setSelectedFile(CONFIG_SENTINEL);
      setTooLarge(result.tooLarge);
      setFileMeta({
        sizeBytes: result.sizeBytes,
        modifiedAt: result.modifiedAt,
        needsReload: true,
      });
      setConfigHash(result.configHash ?? null);
      if (result.content !== null) {
        setEditorContent(result.content);
        setOriginalContent(result.content);
      } else {
        setEditorContent("");
        setOriginalContent("");
      }
    } catch {
      setError(
        options?.afterSave
          ? "Saved openclaw.json, but failed to refresh latest content."
          : "Failed to load openclaw.json",
      );
    } finally {
      setFileLoading(false);
    }
  }, []);

  const loadFile = useCallback(async (filePath: string) => {
    setFileLoading(true);
    setError(null);
    setJsonError(null);
    try {
      const result = isSkillPath(filePath)
        ? await api.workspace.skillRead(extractSlug(filePath))
        : await api.workspace.fileRead(filePath);
      setSelectedFile(filePath);
      setTooLarge(result.tooLarge);
      setFileMeta({
        sizeBytes: result.sizeBytes,
        modifiedAt: result.modifiedAt,
        needsReload: result.needsReload,
      });
      setConfigHash(null);
      if (result.content !== null) {
        setEditorContent(result.content);
        setOriginalContent(result.content);
      } else {
        setEditorContent("");
        setOriginalContent("");
      }
    } catch {
      setError(`Failed to load ${filePath}`);
    } finally {
      setFileLoading(false);
    }
  }, []);

  function handleFileClick(filePath: string) {
    if (filePath === selectedFile) return;
    if (isDirty) {
      pendingSwitchRef.current = filePath;
      setConfirmSwitchOpen(true);
      return;
    }
    if (filePath === CONFIG_SENTINEL) {
      loadConfig();
    } else {
      loadFile(filePath);
    }
  }

  function confirmSwitch() {
    setConfirmSwitchOpen(false);
    const target = pendingSwitchRef.current;
    pendingSwitchRef.current = null;
    if (!target) return;
    if (target === CONFIG_SENTINEL) {
      loadConfig();
    } else {
      loadFile(target);
    }
  }

  // ─── Save ──────────────────────────────────────────────────────────────────

  async function handleSave() {
    if (!selectedFile) return;

    if (isConfig) {
      const err = validateJson(editorContent);
      if (err) {
        setJsonError(err);
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      if (isConfig) {
        if (!configHash) {
          setError("Reload openclaw.json before saving.");
          return;
        }
        const result = await api.workspace.configWrite(editorContent, configHash);
        setOriginalContent(editorContent);
        setConfigHash(result.configHash ?? configHash);
        setConfirmSaveOpen(false);
        setPendingReload(true);
        await loadConfig({ afterSave: true });
      } else {
        const result = isSkillPath(selectedFile)
          ? await api.workspace.skillWrite(
              extractSlug(selectedFile),
              editorContent,
            )
          : await api.workspace.fileWrite(selectedFile, editorContent);
        setOriginalContent(editorContent);
        setConfirmSaveOpen(false);
        if (result.needsReload) {
          setPendingReload(true);
        }
        await loadData();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "config_conflict") {
        setError("openclaw.json changed elsewhere. Reload it before saving.");
      } else {
        setError(isConfig ? "Failed to save openclaw.json" : "Failed to save file");
      }
    } finally {
      setSaving(false);
    }
  }

  // ─── Render states ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex items-center gap-3 rounded-full border border-border bg-card px-5 py-3 text-sm text-muted-foreground shadow-sm">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Loading workspace...
        </div>
      </div>
    );
  }

  if (!isRunning) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Workspace"
          description="Manage your OpenClaw workspace configuration files."
        />
        <Card className="border-dashed border-slate-300 dark:border-zinc-600">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <AlertTriangle className="mb-4 h-10 w-10 text-amber-500" />
            <p className="mb-2 text-lg font-medium text-foreground">
              Your OpenClaw is not running
            </p>
            <p className="mb-6 max-w-md text-center text-sm text-muted-foreground">
              Please start your instance first before editing workspace
              configuration files.
            </p>
            <Button asChild>
              <Link href="/dashboard">
                Go to Dashboard
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const grouped = CATEGORY_ORDER.map((cat) => ({
    category: cat,
    label: CATEGORY_LABELS[cat],
    files: files.filter((f) => f.category === cat),
  })).filter((g) => g.files.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace"
        description="Manage your OpenClaw workspace configuration files."
      />

      {instances.length > 0 && (
        <div className="grid gap-4">
          {instances.map((inst) => (
            <InstanceCard
              key={inst.id}
              instance={inst}
              actionLoading={instanceActionLoading}
              onAction={async (id, action) => {
                setInstanceActionLoading(`${action}-${id}`);
                try {
                  if (action === "stop") await api.instances.stop(id);
                  else if (action === "start") await api.instances.start(id);
                  else await api.instances.destroy(id);
                  await loadData();
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : `Instance ${action} failed`,
                  );
                } finally {
                  setInstanceActionLoading(null);
                }
              }}
              onError={setError}
              onRestarted={() => setPendingReload(false)}
            />
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400">
          {error}
        </div>
      )}

      {pendingReload && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-400">
          <Info className="h-4 w-4 shrink-0" />
          <span>
            Configuration has been updated. Restart OpenClaw to apply changes.
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        {/* File list */}
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Files
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 p-3 pt-0">
            {/* Workspace files by category */}
            <div>
              <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400 dark:text-zinc-500">
                Configuration
              </p>
              <div className="space-y-0.5">
                <button
                  onClick={() => handleFileClick(CONFIG_SENTINEL)}
                  className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                    selectedFile === CONFIG_SENTINEL
                      ? "bg-slate-100 font-medium text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"
                      : "text-slate-600 hover:bg-slate-50 dark:text-zinc-400 dark:hover:bg-zinc-800/50"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Settings className="h-3.5 w-3.5 shrink-0" />
                    openclaw.json
                  </span>
                </button>
              </div>
            </div>
            {grouped.map((group) => (
              <div key={group.category}>
                <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400 dark:text-zinc-500">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.files.map((file) => (
                    <button
                      key={file.path}
                      onClick={() => handleFileClick(file.path)}
                      className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                        selectedFile === file.path
                          ? "bg-slate-100 font-medium text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"
                          : "text-slate-600 hover:bg-slate-50 dark:text-zinc-400 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        {file.name}
                      </span>
                      <span className="ml-2 shrink-0 text-[11px] text-slate-400 dark:text-zinc-500">
                        {formatBytes(file.sizeBytes)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {files.length === 0 && !isConfig && (
              <p className="px-2 py-4 text-center text-sm text-slate-400 dark:text-zinc-500">
                No workspace files found
              </p>
            )}
          </CardContent>
        </Card>

        {/* Editor */}
        <Card>
          {selectedFile ? (
            <>
              <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    {isConfig ? (
                      <Settings className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                    {selectedDisplayName}
                    {isDirty && (
                      <Badge
                        variant="warning"
                        className="text-[10px] uppercase"
                      >
                        Modified
                      </Badge>
                    )}
                  </CardTitle>
                  {fileMeta && (
                    <CardDescription className="mt-1.5">
                      {formatBytes(fileMeta.sizeBytes)} &middot; Modified{" "}
                      {formatDate(fileMeta.modifiedAt)}
                      {isConfig && (
                        <span className="ml-2 text-amber-600 dark:text-amber-400">
                          &middot; Restart required after save
                        </span>
                      )}
                      {!isConfig && fileMeta.needsReload && (
                        <span className="ml-2 text-amber-600 dark:text-amber-400">
                          &middot; Requires reload
                        </span>
                      )}
                    </CardDescription>
                  )}
                  {isConfig && jsonError && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                      JSON syntax error: {jsonError}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    if (isConfig) {
                      const err = validateJson(editorContent);
                      if (err) {
                        setJsonError(err);
                        return;
                      }
                      setJsonError(null);
                    }
                    setConfirmSaveOpen(true);
                  }}
                  disabled={!isDirty || saving || tooLarge}
                  {...demoDisabledProps()}
                >
                  <Save className="h-3 w-3" />
                  Save
                </Button>
              </CardHeader>
              <CardContent>
                {fileLoading ? (
                  <div className="flex h-64 items-center justify-center">
                    <RefreshCw className="h-5 w-5 animate-spin text-slate-400" />
                  </div>
                ) : tooLarge ? (
                  <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/30">
                    <AlertTriangle className="mb-3 h-8 w-8 text-amber-500" />
                    <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                      File too large to edit in browser
                    </p>
                    <p className="mt-1 text-xs text-amber-600/80 dark:text-amber-500/80">
                      {fileMeta && formatBytes(fileMeta.sizeBytes)} — maximum
                      display size is 512 KB
                    </p>
                  </div>
                ) : (
                  <textarea
                    value={editorContent}
                    onChange={(e) => {
                      setEditorContent(e.target.value);
                      if (isConfig && jsonError) {
                        setJsonError(null);
                      }
                    }}
                    spellCheck={false}
                    readOnly={DEMO_MODE}
                    className="h-[60vh] w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-sm leading-relaxed text-slate-900 outline-none transition-colors focus:border-slate-300 focus:ring-1 focus:ring-slate-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-600 dark:focus:ring-zinc-600"
                  />
                )}
              </CardContent>
            </>
          ) : (
            <CardContent className="flex h-80 flex-col items-center justify-center text-slate-400 dark:text-zinc-500">
              <FileText className="mb-3 h-10 w-10" />
              <p className="text-sm">Select a file to edit</p>
            </CardContent>
          )}
        </Card>
      </div>

      {/* Save confirmation dialog */}
      <Dialog open={confirmSaveOpen} onOpenChange={setConfirmSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save changes?</DialogTitle>
            <DialogDescription>
              Are you sure you want to save changes to{" "}
              <span className="font-medium text-foreground">
                {selectedDisplayName}
              </span>
              ?
              {isConfig && (
                <span className="mt-2 block text-amber-600 dark:text-amber-400">
                  You will need to restart OpenClaw for changes to take effect.
                </span>
              )}
              {!isConfig && fileMeta?.needsReload && (
                <span className="mt-2 block text-amber-600 dark:text-amber-400">
                  This file requires a gateway reload to take effect.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmSaveOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? (
                <>
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Saving...
                </>
              ) : (
                "Confirm Save"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsaved changes confirmation dialog */}
      <Dialog open={confirmSwitchOpen} onOpenChange={setConfirmSwitchOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              You have unsaved changes in{" "}
              <span className="font-medium text-foreground">
                {selectedDisplayName}
              </span>
              . They will be lost if you switch files. Continue?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmSwitchOpen(false);
                pendingSwitchRef.current = null;
              }}
            >
              Stay
            </Button>
            <Button variant="destructive" onClick={confirmSwitch}>
              Discard & Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
