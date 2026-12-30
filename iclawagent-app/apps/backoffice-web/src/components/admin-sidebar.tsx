"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Server,
  LinkIcon,
  Bot,
  BarChart3,
  LogOut,
  Menu,
  ScrollText,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  ClipboardList,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ThemeToggle } from "@/components/theme-toggle";
import { DEMO_MODE } from "@/lib/demo/config";
import { demoDisabledProps } from "@/lib/demo/disabled";
import { demoAdmin } from "@/lib/demo/fixtures/auth";
import { createClient } from "@/lib/supabase/client";
import { Logo } from "@/components/logo";

const sidebarLinks = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/members", label: "Members", icon: Users },
  { href: "/waitlist", label: "Access Requests", icon: ClipboardList },
  { href: "/instances", label: "Instances", icon: Server },
  { href: "/zeabur-servers", label: "Zeabur Servers", icon: Server },
  { href: "/pairings", label: "Pairings", icon: LinkIcon },
  { href: "/bots", label: "BYOB Bots", icon: Bot },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/audit", label: "Audit Logs", icon: ScrollText },
].filter((link) => !DEMO_MODE || link.href !== "/zeabur-servers");

export function AdminSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
  }

  function isActive(href: string) {
    if (href === "/") return pathname === "/";
    return pathname.startsWith(href);
  }

  return (
    <>
      {/* Mobile top bar */}
      <div className="flex items-center border-b px-4 py-3 md:hidden">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMobileOpen(true)}
        >
          <Menu className="h-5 w-5" />
        </Button>
        <span className="ml-2 font-bold">Backoffice</span>
      </div>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Mobile drawer */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r bg-background transition-transform md:hidden",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between px-4 py-4">
          <div className="flex items-center gap-2">
            <Logo className="h-12 w-12 text-primary" />
            <span className="font-bold text-lg">Backoffice</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <Separator />
        <nav className="flex flex-col gap-1 p-2">
          {sidebarLinks.map((link) => {
            const Icon = link.icon;
            const active = isActive(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                {link.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto p-2">
          <Separator className="mb-2" />
          <DemoAccount />
          <div className="flex items-center justify-between px-3 py-1">
            <ThemeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              className="gap-2 text-muted-foreground"
              {...demoDisabledProps()}
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </Button>
          </div>
        </div>
      </aside>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 flex-col border-r bg-background overflow-hidden transition-all duration-300 md:flex",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-2 px-4 py-4",
            collapsed && "justify-center px-2",
          )}
        >
          <Logo className="h-12 w-12 shrink-0 text-primary" />
          {!collapsed && (
            <span className="font-bold text-lg whitespace-nowrap">
              Backoffice
            </span>
          )}
        </div>
        <Separator />
        <nav className="flex flex-col gap-1 p-2">
          {sidebarLinks.map((link) => {
            const Icon = link.icon;
            const active = isActive(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                title={collapsed ? link.label : undefined}
                className={cn(
                  "flex items-center rounded-md py-2 text-sm font-medium transition-colors",
                  collapsed ? "justify-center px-2" : "gap-3 px-3",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && (
                  <span className="whitespace-nowrap">{link.label}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto p-2">
          <Separator className="mb-2" />
          {!collapsed && <DemoAccount />}
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <ThemeToggle />
              <Button
                variant="ghost"
                size="icon"
                onClick={handleSignOut}
                title="Sign Out"
                className="text-muted-foreground"
                {...demoDisabledProps()}
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between px-3 py-1">
              <ThemeToggle />
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSignOut}
                className="gap-2 text-muted-foreground"
                {...demoDisabledProps()}
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
            </div>
          )}
          <Separator className="my-2" />
          <Button
            variant="ghost"
            size="icon"
            className="w-full text-muted-foreground"
            onClick={() => setCollapsed(!collapsed)}
            title={collapsed ? "展開側邊欄" : "收合側邊欄"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        </div>
      </aside>
    </>
  );
}

function DemoAccount() {
  if (!DEMO_MODE) return null;
  return (
    <p className="truncate px-3 py-1 text-sm text-muted-foreground">
      {demoAdmin.email}
    </p>
  );
}
