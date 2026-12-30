import { DashboardSidebar } from "@/components/dashboard-sidebar";
import { MemberMenu } from "@/components/member-menu";
import { ThemeToggle } from "@/components/theme-toggle";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background md:flex-row">
      <DashboardSidebar />
      <main className="flex-1 overflow-y-auto bg-background">
        <div className="hidden justify-end gap-2 px-4 pt-5 md:flex md:px-8">
          <MemberMenu />
          <ThemeToggle />
        </div>
        <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:pb-10 md:pt-4">
          {children}
        </div>
      </main>
    </div>
  );
}
