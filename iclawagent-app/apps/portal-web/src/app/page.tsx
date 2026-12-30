import Link from "next/link";
import {
  ArchiveRestore,
  ArrowRight,
  Bot,
  ClipboardList,
  MessageSquare,
  Shield,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { NavHeader } from "@/components/nav-header";
import { Footer } from "@/components/footer";
import { Cloud, Lobster, LobsterCloudScene } from "@/components/brand/lobster";
import { DEMO_ADMIN_URL, DEMO_MODE } from "@/lib/demo/config";

const features = [
  {
    icon: Bot,
    title: "One instance per member",
    description:
      "Every member gets a dedicated OpenClaw instance with its own container, workspace and settings.",
  },
  {
    icon: Shield,
    title: "Keys stay in the sidecar",
    description:
      "Model provider keys are held by a sidecar next to each instance. The agent container never sees them.",
  },
  {
    icon: ClipboardList,
    title: "Admin console with audit log",
    description:
      "IT sees every instance in one place, and member and admin actions are recorded in an audit log.",
  },
  {
    icon: UserCheck,
    title: "Access requests",
    description:
      "Members request access, and an admin approves them before an instance can be created.",
  },
  {
    icon: ArchiveRestore,
    title: "Backups and restore",
    description:
      "Back up an instance's configuration before a change, and restore it if something goes wrong.",
  },
  {
    icon: MessageSquare,
    title: "Telegram and mobile access",
    description:
      "Members reach their agent from Telegram, through a shared bot or their own, or from the mobile app.",
  },
];

const primaryCta = DEMO_MODE
  ? { href: "/dashboard", label: "Open the demo dashboard" }
  : { href: "/login", label: "Get started" };

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <NavHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden border-b">
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: "var(--landing-hero-bg)" }}
          />
          <div className="pointer-events-none absolute inset-0 hidden md:block">
            <LobsterCloudScene hue={40} density="medium" />
          </div>
          <div className="container relative mx-auto px-4 py-12 sm:py-16 md:py-20">
            <div className="grid min-h-[calc(100svh-8rem)] items-center gap-8 md:min-h-[560px] md:grid-cols-[1.02fr_0.98fr]">
              <div className="relative z-10">
                <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-3 py-1">
                  <span
                    className="h-2 w-2 rounded-full bg-primary"
                    style={{ animation: "pulseDot 2s ease-in-out infinite" }}
                  />
                  <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Internal platform &middot; One agent per member
                  </span>
                </div>
                <h1
                  className="mb-6 max-w-2xl text-5xl font-normal tracking-tight sm:text-6xl lg:text-7xl"
                  style={{
                    fontFamily: "var(--font-fraunces)",
                    lineHeight: "1.02",
                    letterSpacing: "-0.035em",
                  }}
                >
                  An isolated AI agent{" "}
                  <em className="text-primary" style={{ fontStyle: "italic" }}>
                    for every member of your team.
                  </em>
                </h1>
                <p className="mb-8 max-w-xl text-lg leading-8 text-muted-foreground md:text-xl">
                  Provision, manage and audit a fleet of OpenClaw agent
                  instances from one console. Each member gets their own
                  instance; model keys are held by a sidecar, not by the agent.
                </p>
                <div className="flex flex-col items-start gap-4 sm:flex-row">
                  <Button size="lg" className="rounded-full" asChild>
                    <Link href={primaryCta.href}>
                      {primaryCta.label}
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                  {!DEMO_MODE && (
                    <Button size="lg" variant="secondary" asChild>
                      <Link href="/login?redirect=/dashboard">Go to Dashboard</Link>
                    </Button>
                  )}
                  {DEMO_MODE && DEMO_ADMIN_URL && (
                    <Button size="lg" variant="secondary" className="rounded-full" asChild>
                      <a href={DEMO_ADMIN_URL}>Open the admin console demo</a>
                    </Button>
                  )}
                </div>
              </div>
              {/* Lobster mascot — mobile: 120px inline, desktop: animated cloud scene */}
              <div className="relative mx-auto h-[210px] w-full max-w-[320px] md:hidden">
                <div className="absolute left-0 top-4">
                  <Cloud width={220} opacity={0.78} fill="var(--landing-cloud-fill)" />
                </div>
                <div className="absolute right-4 top-0" style={{ animation: "lobsterHeroBob 5s ease-in-out infinite" }}>
                  <Lobster size={128} hue={40} tilt={-4} />
                </div>
              </div>
              <div className="relative hidden min-h-[470px] md:block">
                <div className="absolute bottom-12 left-1/2 z-10 -translate-x-1/2">
                  <Cloud width={340} opacity={0.96} fill="var(--landing-cloud-fill)" />
                </div>
                <div
                  className="absolute bottom-[58px] left-1/2 z-20 -translate-x-1/2"
                  style={{
                    animation: "lobsterHeroBob 5s ease-in-out infinite",
                    filter: "drop-shadow(0 10px 18px oklch(0.55 0.17 40 / 0.22))",
                  }}
                >
                  <Lobster size={280} hue={40} tilt={-4} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="container mx-auto px-4 py-20 md:py-24">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <h2
              className="mb-4 text-4xl font-normal tracking-tight md:text-5xl"
              style={{ fontFamily: "var(--font-fraunces)", lineHeight: "1.05" }}
            >
              Built for teams that run their own agents
            </h2>
            <p className="text-muted-foreground">
              Members get an agent that is theirs alone. IT keeps control of
              access, keys, changes and recovery.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <Card
                  key={feature.title}
                  className="relative min-h-[240px] overflow-hidden border bg-card shadow-none"
                  style={{ borderRadius: "var(--radius-card, 20px)" }}
                >
                  <div className="absolute -right-5 -top-5 opacity-80">
                    <Lobster
                      size={78}
                      hue={40 + index * 16}
                      tilt={index % 2 ? 18 : -14}
                    />
                  </div>
                  <CardHeader className="pb-3">
                    <div className="mb-12 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
                      <Icon className="h-5 w-5 text-primary" />
                    </div>
                    <CardTitle
                      className="text-xl font-medium"
                      style={{ fontFamily: "var(--font-fraunces)" }}
                    >
                      {feature.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-6">
                      {feature.description}
                    </CardDescription>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        {/* CTA */}
        <section className="container mx-auto px-4 py-20 text-center md:py-24">
          <h2
            className="mb-4 text-4xl font-normal tracking-tight"
            style={{ fontFamily: "var(--font-fraunces)", lineHeight: "1.05" }}
          >
            {DEMO_MODE ? "See it with sample data" : "Ready to get started?"}
          </h2>
          <p className="mb-8 text-muted-foreground">
            Set up an agent, connect Telegram and manage backups from the member
            portal.
          </p>
          <Button size="lg" className="rounded-full" asChild>
            <Link href={primaryCta.href}>
              {primaryCta.label}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </section>
      </main>

      <Footer />
    </div>
  );
}
