"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import type {
  BackofficeZeaburServer,
  CreateZeaburServerRequest,
  PatchZeaburServerRequest,
} from "@iclawagent/shared";

interface ServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: BackofficeZeaburServer | null;
  onSaved: () => void;
}

export function ServerDialog({
  open,
  onOpenChange,
  server,
  onSaved,
}: ServerDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    code: "",
    label: "",
    cloud: "",
    regionHint: "",
    projectId: "",
    environmentId: "",
    maxInstances: "10",
    notes: "",
  });

  useEffect(() => {
    if (server) {
      setFormData({
        code: server.code,
        label: server.label,
        cloud: server.cloud,
        regionHint: server.regionHint || "",
        projectId: server.projectId,
        environmentId: server.environmentId,
        maxInstances: String(server.maxInstances),
        notes: server.notes || "",
      });
    } else {
      setFormData({
        code: "",
        label: "",
        cloud: "",
        regionHint: "",
        projectId: "",
        environmentId: "",
        maxInstances: "10",
        notes: "",
      });
    }
    setError(null);
  }, [server, open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const maxInstances = parseInt(formData.maxInstances, 10);
      if (isNaN(maxInstances) || maxInstances < 0) {
        setError("Max instances must be a non-negative number");
        setLoading(false);
        return;
      }

      if (server) {
        // Edit existing
        const patchReq: PatchZeaburServerRequest = {
          label: formData.label,
          cloud: formData.cloud,
          regionHint: formData.regionHint || null,
          maxInstances,
          notes: formData.notes || null,
        };
        await api.zeaburServers.patch(server.id, patchReq);
      } else {
        // Create new
        const createReq: CreateZeaburServerRequest = {
          code: formData.code,
          label: formData.label,
          cloud: formData.cloud,
          regionHint: formData.regionHint || null,
          projectId: formData.projectId,
          environmentId: formData.environmentId,
          maxInstances,
          notes: formData.notes || null,
        };
        await api.zeaburServers.create(createReq);
      }

      onOpenChange(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "duplicate_code") {
          setError("Server code already exists");
        } else if (err.code === "invalid_code_pattern") {
          setError("Code must be lowercase alphanumeric with hyphens");
        } else if (err.code === "invalid_project_environment") {
          setError("Invalid Project ID or Environment ID");
        } else {
          setError(err.message || "Failed to save server");
        }
      } else {
        setError(
          err instanceof Error ? err.message : "An unexpected error occurred",
        );
      }
    } finally {
      setLoading(false);
    }
  }

  function updateField(field: string, value: string) {
    setFormData((prev) => ({ ...prev, [field]: value }));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {server ? "Edit Server" : "Add New Server"}
          </DialogTitle>
          <DialogDescription>
            {server
              ? "Update server metadata. Code cannot be changed."
              : "Register a new Zeabur server and assign it to a project/environment."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">
              {error}
            </div>
          )}

          {server ? (
            <div>
              <Label className="text-sm font-medium">Code (Read-only)</Label>
              <Input
                disabled
                value={formData.code}
                className="mt-1 bg-muted"
              />
            </div>
          ) : (
            <div>
              <Label htmlFor="code" className="text-sm font-medium">
                Code *
              </Label>
              <Input
                id="code"
                required
                placeholder="e.g., tencent-sv, hetzner-nbg-1"
                value={formData.code}
                onChange={(e) => updateField("code", e.target.value)}
                className="mt-1"
                pattern="[a-z0-9][a-z0-9-]{1,63}"
                title="Lowercase alphanumeric with hyphens (2-64 chars)"
                disabled={loading}
              />
            </div>
          )}

          <div>
            <Label htmlFor="label" className="text-sm font-medium">
              Label *
            </Label>
            <Input
              id="label"
              required
              placeholder="e.g., Santa Clara, CA (US)"
              value={formData.label}
              onChange={(e) => updateField("label", e.target.value)}
              className="mt-1"
              disabled={loading}
            />
          </div>

          <div>
            <Label htmlFor="cloud" className="text-sm font-medium">
              Cloud Provider *
            </Label>
            <Input
              id="cloud"
              required
              placeholder="e.g., Tencent Cloud, Hetzner"
              value={formData.cloud}
              onChange={(e) => updateField("cloud", e.target.value)}
              className="mt-1"
              disabled={loading}
            />
          </div>

          <div>
            <Label htmlFor="regionHint" className="text-sm font-medium">
              Region Hint (Optional)
            </Label>
            <Input
              id="regionHint"
              placeholder="e.g., us, eu, asia"
              value={formData.regionHint}
              onChange={(e) => updateField("regionHint", e.target.value)}
              className="mt-1"
              disabled={loading}
            />
          </div>

          {!server && (
            <>
              <div>
                <Label htmlFor="projectId" className="text-sm font-medium">
                  Project ID *
                </Label>
                <Input
                  id="projectId"
                  required
                  placeholder="Zeabur project ID"
                  value={formData.projectId}
                  onChange={(e) => updateField("projectId", e.target.value)}
                  className="mt-1"
                  disabled={loading}
                />
              </div>

              <div>
                <Label htmlFor="environmentId" className="text-sm font-medium">
                  Environment ID *
                </Label>
                <Input
                  id="environmentId"
                  required
                  placeholder="Zeabur environment ID"
                  value={formData.environmentId}
                  onChange={(e) =>
                    updateField("environmentId", e.target.value)
                  }
                  className="mt-1"
                  disabled={loading}
                />
              </div>
            </>
          )}

          <div>
            <Label htmlFor="maxInstances" className="text-sm font-medium">
              Max Instances *
            </Label>
            <Input
              id="maxInstances"
              type="number"
              required
              min="0"
              value={formData.maxInstances}
              onChange={(e) => updateField("maxInstances", e.target.value)}
              className="mt-1"
              disabled={loading}
            />
          </div>

          <div>
            <Label htmlFor="notes" className="text-sm font-medium">
              Notes (Optional)
            </Label>
            <Textarea
              id="notes"
              placeholder="Internal notes (e.g., 'Production backup', 'High-memory tier')"
              value={formData.notes}
              onChange={(e) => updateField("notes", e.target.value)}
              className="mt-1"
              disabled={loading}
              rows={3}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving..." : server ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
