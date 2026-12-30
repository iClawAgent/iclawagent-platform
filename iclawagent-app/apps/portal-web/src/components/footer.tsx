import Link from "next/link";
import { DEMO_MODE } from "@/lib/demo/config";
import { ClawLogo } from "@/components/brand/claw-logo";

export function Footer() {
  return (
    <footer
      className="border-t"
      style={{
        background: "var(--bg-footer, hsl(var(--muted)))",
      }}
    >
      <div className="container mx-auto flex flex-col items-center justify-between gap-4 px-4 py-8 md:flex-row">
        <div className="flex items-center gap-2">
          <ClawLogo size={20} hue={40} />
          <span className="text-sm text-muted-foreground">
            &copy; {new Date().getFullYear()} iClawAgent. Made with care by a very small team and their lobsters.
          </span>
        </div>
        <nav className="flex gap-4 text-sm text-muted-foreground">
          {DEMO_MODE ? (
            <Link href="/dashboard" className="hover:text-foreground">
              Dashboard
            </Link>
          ) : (
            <>
              <Link href="/pricing" className="hover:text-foreground">
                Pricing
              </Link>
              <Link href="/login" className="hover:text-foreground">
                Sign In
              </Link>
            </>
          )}
        </nav>
      </div>
    </footer>
  );
}
