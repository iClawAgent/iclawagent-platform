"use client";

import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { AUDIT_CATEGORY_VALUES, AUDIT_OUTCOME_VALUES } from "@iclawagent/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DEMO_MODE } from "@/lib/demo/config";

const CATEGORY_OPTIONS = AUDIT_CATEGORY_VALUES.filter(
  (category) => !DEMO_MODE || category !== "billing",
);

export interface AuditFilterState {
  memberId: string;
  actorEmail: string;
  action: string;
  category: string;
  outcome: string;
  requestId: string;
  targetType: string;
  targetId: string;
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilterState = {
  memberId: "",
  actorEmail: "",
  action: "",
  category: "",
  outcome: "",
  requestId: "",
  targetType: "",
  targetId: "",
  from: "",
  to: "",
};

interface AuditFilterBarProps {
  value: AuditFilterState;
  onChange: (value: AuditFilterState) => void;
  onSearch: () => void;
  /** 'backoffice' shows the actor-email filter; 'portal' shows the target pair. */
  mode: "backoffice" | "portal";
  disabled?: boolean;
  searchDisabled?: boolean;
}

export function AuditFilterBar({
  value,
  onChange,
  onSearch,
  mode,
  disabled = false,
  searchDisabled = false,
}: AuditFilterBarProps) {
  const set = (patch: Partial<AuditFilterState>) => onChange({ ...value, ...patch });
  const toIso = (local: string) => (local ? new Date(local).toISOString() : "");
  const toLocal = (iso: string) => (iso ? iso.slice(0, 16) : "");

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-4">
        <Field label="Target member ID">
          <Input
            value={value.memberId}
            onChange={(e) => set({ memberId: e.target.value })}
            placeholder="member uuid"
          />
        </Field>
        {mode === "backoffice" && (
          <Field label="Actor email">
            <Input
              value={value.actorEmail}
              onChange={(e) => set({ actorEmail: e.target.value })}
              placeholder="admin@example.com"
            />
          </Field>
        )}
        <Field label="Action">
          <Input
            value={value.action}
            onChange={(e) => set({ action: e.target.value })}
            placeholder={`${mode}.member.update_status`}
          />
        </Field>
        <Field label="Category">
          <Select
            value={value.category}
            onChange={(e) => set({ category: e.target.value })}
          >
            <option value="">All categories</option>
            {CATEGORY_OPTIONS.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Outcome">
          <Select
            value={value.outcome}
            onChange={(e) => set({ outcome: e.target.value })}
          >
            <option value="">All outcomes</option>
            {AUDIT_OUTCOME_VALUES.map((outcome) => (
              <option key={outcome} value={outcome}>
                {outcome}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Request ID">
          <Input
            value={value.requestId}
            onChange={(e) => set({ requestId: e.target.value })}
            placeholder="x-request-id"
          />
        </Field>
        {mode === "portal" && (
          <>
            <Field label="Target type">
              <Input
                value={value.targetType}
                onChange={(e) => set({ targetType: e.target.value })}
                placeholder="member_telegram_bots"
              />
            </Field>
            <Field label="Target ID">
              <Input
                value={value.targetId}
                onChange={(e) => set({ targetId: e.target.value })}
                placeholder="target id"
              />
            </Field>
          </>
        )}
        <Field label="From">
          <Input
            type="datetime-local"
            value={toLocal(value.from)}
            onChange={(e) => set({ from: toIso(e.target.value) })}
          />
        </Field>
        <Field label="To">
          <Input
            type="datetime-local"
            value={toLocal(value.to)}
            onChange={(e) => set({ to: toIso(e.target.value) })}
          />
        </Field>
      </div>
      <Button
        onClick={onSearch}
        disabled={disabled || searchDisabled}
        className="gap-2"
      >
        <Search className="h-4 w-4" />
        Search
      </Button>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
