"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMember } from "@/hooks/use-member";
import { DEMO_MODE, demoDisabledProps } from "@/lib/demo/config";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

function MemberAvatar({
  displayName,
  email,
  avatarUrl,
}: {
  displayName: string | null;
  email: string;
  avatarUrl?: string | null;
}) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={displayName ?? email}
        className="h-8 w-8 shrink-0 rounded-full object-cover"
      />
    );
  }

  const initial = (displayName?.[0] ?? email[0] ?? "?").toUpperCase();
  return (
    <span
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary"
      title={displayName ?? email}
    >
      {initial}
    </span>
  );
}

export function MemberMenu({ className }: { className?: string }) {
  const router = useRouter();
  const { member, loading } = useMember();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/");
  }

  if (loading && !member) {
    return (
      <div
        className={cn(
          "h-10 w-28 animate-pulse rounded-full border border-border bg-muted/60",
          className,
        )}
      />
    );
  }

  if (!member) {
    return null;
  }

  const primary = member.displayName ?? "Member";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-10 max-w-[220px] items-center gap-2 rounded-full border border-border bg-background/70 px-2.5 pr-3 text-left text-sm shadow-sm backdrop-blur transition-colors hover:bg-accent hover:text-foreground",
            className,
          )}
        >
          <MemberAvatar
            displayName={member.displayName}
            email={member.email}
            avatarUrl={member.avatarUrl}
          />
          <span className="hidden min-w-0 flex-col leading-tight sm:flex">
            <span className="truncate font-medium text-foreground">
              {primary}
            </span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64 rounded-2xl p-2">
        <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2">
          <MemberAvatar
            displayName={member.displayName}
            email={member.email}
            avatarUrl={member.avatarUrl}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">
              {primary}
            </span>
            <span className="block truncate text-xs font-normal text-muted-foreground">
              {member.email}
            </span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={DEMO_MODE ? undefined : handleSignOut}
          className="cursor-pointer rounded-xl px-2 py-2 text-muted-foreground focus:text-foreground"
          {...demoDisabledProps()}
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
