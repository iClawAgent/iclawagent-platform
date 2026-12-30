"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { MemberMenu } from "@/components/member-menu";
import { useMember } from "@/hooks/use-member";
import { DEMO_MODE } from "@/lib/demo/config";
import { cn } from "@/lib/utils";
import { ClawLogo } from "@/components/brand/claw-logo";

const navLinks = [
  { href: "/", label: "Home" },
  { href: "/pricing", label: "Pricing" },
].filter((link) => !(DEMO_MODE && link.href === "/pricing"));

export function NavHeader() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { member, loading } = useMember();

  return (
    <header
      className="sticky top-0 z-50 w-full border-b"
      style={{ background: "var(--nav-bg, hsl(var(--background) / 0.92))", backdropFilter: "blur(14px)", borderColor: "var(--nav-border, hsl(var(--border)))" }}
    >
      <div className="container mx-auto flex h-16 items-center justify-between px-4">
        <Link href="/" className="flex items-center gap-2">
          <ClawLogo size={32} hue={40} />
          <span
            className="font-medium tracking-[-0.02em] text-foreground"
            style={{ fontFamily: "var(--font-fraunces)", fontSize: "20px" }}
          >
            iClawAgent
          </span>
        </Link>

        <nav className="hidden items-center gap-6 md:flex">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                "text-sm font-medium transition-colors hover:text-primary",
                pathname === link.href
                  ? "text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          {loading ? (
            <div className="h-10 w-28 animate-pulse rounded-full border border-border bg-muted/60" />
          ) : member ? (
            <>
              <Button variant="ghost" asChild>
                <Link href="/dashboard">Dashboard</Link>
              </Button>
              <MemberMenu />
            </>
          ) : (
            <>
              <Button variant="ghost" asChild>
                <Link href="/login">Sign In</Link>
              </Button>
              <Button className="rounded-full" asChild>
                <Link href="/login">Get started</Link>
              </Button>
            </>
          )}
          <ThemeToggle />
        </div>

        <div className="flex items-center gap-2 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(!mobileOpen)}
          >
            {mobileOpen ? (
              <X className="h-5 w-5" />
            ) : (
              <Menu className="h-5 w-5" />
            )}
          </Button>
          <ThemeToggle />
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t bg-background px-4 py-4 md:hidden">
          <nav className="flex flex-col gap-3">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-muted-foreground hover:text-foreground"
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            <div className="flex flex-col gap-2 pt-2">
              {member ? (
                <>
                  <Button variant="outline" asChild>
                    <Link href="/dashboard" onClick={() => setMobileOpen(false)}>
                      Dashboard
                    </Link>
                  </Button>
                  <MemberMenu className="self-start" />
                </>
              ) : (
                !loading && (
                  <>
                    <Button variant="outline" asChild>
                      <Link href="/login">Sign In</Link>
                    </Button>
                    <Button className="rounded-full" asChild>
                      <Link href="/login">Get started</Link>
                    </Button>
                  </>
                )
              )}
              <div className="flex justify-end pt-1">
                <ThemeToggle />
              </div>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
