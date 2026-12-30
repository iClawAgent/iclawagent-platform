"use client";

import { useState } from "react";
import { AlertTriangle, Save } from "lucide-react";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DEMO_MODE } from "@/lib/demo/config";
import { demoDisabledProps } from "@/lib/demo/disabled";
import type {
  BackofficeMemberListItem,
  BackofficeMemberUpdateRequest,
  MemberPlan,
} from "@iclawagent/shared";

interface MemberAccountCardProps {
  member: BackofficeMemberListItem;
  saving: boolean;
  confirmDisable: boolean;
  onConfirmDisableChange: (open: boolean) => void;
  onUpdate: (updates: BackofficeMemberUpdateRequest) => void;
}

/** Plan override and account enable/disable. Demo mode shows only the latter. */
export function MemberAccountCard({
  member,
  saving,
  confirmDisable,
  onConfirmDisableChange,
  onUpdate,
}: MemberAccountCardProps) {
  const [planOverride, setPlanOverride] = useState<MemberPlan>(member.plan);
  const isActive = member.status === "active";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">
          {DEMO_MODE ? "Account Access" : "Plan Override"}
        </CardTitle>
        <CardDescription>
          {DEMO_MODE
            ? "Disable or enable the account"
            : "Change the member's plan or disable/enable the account"}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!DEMO_MODE && (
          <div className="space-y-2">
            <Label>Plan</Label>
            <Select
              value={planOverride}
              onChange={(e) =>
                setPlanOverride(e.target.value as MemberPlan)
              }
            >
              <option value="free_trial">Free Trial</option>
              <option value="plus">Plus</option>
              <option value="pro">Pro</option>
            </Select>
          </div>
        )}
        <div className="flex gap-2">
          {!DEMO_MODE && (
            <Button
              onClick={() =>
                onUpdate({
                  plan: planOverride as MemberPlan,
                })
              }
              disabled={saving || planOverride === member.plan}
              className="gap-2"
            >
              <Save className="h-4 w-4" />
              Save Plan
            </Button>
          )}

          {isActive ? (
            <Dialog
              open={confirmDisable}
              onOpenChange={onConfirmDisableChange}
            >
              <DialogTrigger asChild>
                <Button
                  variant="destructive"
                  className="gap-2"
                  {...demoDisabledProps()}
                >
                  <AlertTriangle className="h-4 w-4" />
                  Disable Account
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Disable Member</DialogTitle>
                  <DialogDescription>
                    Are you sure? The member will lose access to their
                    instance.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => onConfirmDisableChange(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={saving}
                    onClick={() =>
                      onUpdate({ status: "disabled" })
                    }
                  >
                    Confirm Disable
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => onUpdate({ status: "active" })}
              {...demoDisabledProps()}
            >
              Enable Account
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
