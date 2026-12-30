"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Settings,
  MessageSquare,
  CreditCard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Wrench,
  Puzzle,
  AtSign,
  FileText,
  HardDrive,
  Mail,
  Smartphone,
  X,
} from "lucide-react";
import { useState } from "react";
import { DEMO_MODE } from "@/lib/demo/config";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MemberMenu } from "@/components/member-menu";
import { ThemeToggle } from "@/components/theme-toggle";
import { ClawLogo } from "@/components/brand/claw-logo";

const sidebarLinks = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/setup", label: "Setup", icon: Wrench },
  { href: "/skills", label: "Skills", icon: Puzzle },
  { href: "/x-twitter", label: "X/Twitter", icon: AtSign },
  { href: "/google", label: "Google", icon: Mail },
  { href: "/workspace", label: "Workspace", icon: FileText },
  { href: "/backups", label: "Backups", icon: HardDrive },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/telegram", label: "Telegram", icon: MessageSquare },
  { href: "/mobile-pairing", label: "Mobile App", icon: Smartphone },
  { href: "/subscription", label: "Subscription", icon: CreditCard },
].filter((link) => !(DEMO_MODE && link.href === "/subscription"));

function SidebarDivider() {
  return <div className="h-px w-full bg-sidebar-border" />;
}

export function DashboardSidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  return (
    <>
      {/* Mobile top bar */}
      <div className="flex items-center justify-between border-b border-sidebar-border bg-sidebar/90 px-4 py-3 backdrop-blur md:hidden">
        <div className="flex items-center">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </Button>
          <span
            className="ml-2 font-medium text-sidebar-foreground"
            style={{ fontFamily: "var(--font-fraunces)" }}
          >
            iClawAgent
          </span>
        </div>
        <div className="flex items-center gap-2">
          <MemberMenu className="max-w-[140px] sm:max-w-[220px]" />
          <ThemeToggle />
        </div>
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
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-sidebar-border bg-sidebar/90 backdrop-blur transition-transform md:hidden",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between px-4 py-4">
          <div className="flex items-center gap-2">
            <ClawLogo size={28} hue={40} />
            <span
              className="font-medium text-lg text-sidebar-foreground"
              style={{ fontFamily: "var(--font-fraunces)" }}
            >
              iClawAgent
            </span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <SidebarDivider />
        <nav className="flex flex-col gap-1 p-3">
          {sidebarLinks.map((link) => {
            const Icon = link.icon;
            const active = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-sidebar-accent text-sidebar-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
                {link.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto p-3">
          <SidebarDivider />
        </div>
      </aside>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 flex-col border-r border-sidebar-border bg-sidebar/90 backdrop-blur overflow-hidden transition-all duration-300 md:flex",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-2 px-4 py-4",
            collapsed && "justify-center px-2",
          )}
        >
          <ClawLogo size={28} hue={40} />
          {!collapsed && (
            <span
              className="font-medium text-lg whitespace-nowrap text-sidebar-foreground"
              style={{ fontFamily: "var(--font-fraunces)" }}
            >
              iClawAgent
            </span>
          )}
        </div>
        <SidebarDivider />
        <nav className="flex flex-col gap-1 p-3">
          {sidebarLinks.map((link) => {
            const Icon = link.icon;
            const active = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                title={collapsed ? link.label : undefined}
                className={cn(
                  "flex items-center rounded-2xl py-2.5 text-sm font-medium transition-colors",
                  collapsed ? "justify-center px-2" : "gap-3 px-3",
                  active
                    ? "bg-sidebar-accent text-sidebar-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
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
        <div className="mt-auto p-3">
          <SidebarDivider />
          <div className="mt-3">
            <Button
              variant="ghost"
              size="icon"
              className="w-full text-muted-foreground hover:text-sidebar-foreground"
              onClick={() => setCollapsed(!collapsed)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}
