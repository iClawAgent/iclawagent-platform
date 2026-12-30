import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { NavHeader } from "@/components/nav-header";
import { Footer } from "@/components/footer";
import { DEMO_MODE } from "@/lib/demo/config";

const plans = [
  {
    name: "Free",
    price: "$0",
    period: "/month",
    description: "Perfect for trying out iClawAgent",
    features: {
      "Daily messages": "8/day",
      "LLM Provider": "Google Gemini",
      "Model": "Gemini 2.0 Flash",
      "Telegram bot": "Platform bot",
      "BYOB (Bring Your Own Bot)": false,
      "Custom API key": false,
      "Priority support": false,
      "API access": false,
    },
    cta: "Start Free",
    popular: false,
  },
  {
    name: "Plus",
    price: "$9",
    period: "/month",
    description: "For daily users who need more",
    features: {
      "Daily messages": "Unlimited",
      "LLM Provider": "All providers",
      "Model": "All standard models",
      "Telegram bot": "Platform bot",
      "BYOB (Bring Your Own Bot)": true,
      "Custom API key": true,
      "Priority support": true,
      "API access": false,
    },
    cta: "Get Plus",
    popular: true,
  },
  {
    name: "Pro",
    price: "$29",
    period: "/month",
    description: "Full power for professionals",
    features: {
      "Daily messages": "Unlimited",
      "LLM Provider": "All providers",
      "Model": "All models including GPT-4o",
      "Telegram bot": "Platform bot",
      "BYOB (Bring Your Own Bot)": true,
      "Custom API key": true,
      "Priority support": true,
      "API access": true,
    },
    cta: "Get Pro",
    popular: false,
  },
];

const featureRows = [
  "Daily messages",
  "LLM Provider",
  "Model",
  "Telegram bot",
  "BYOB (Bring Your Own Bot)",
  "Custom API key",
  "Priority support",
  "API access",
];

export default function PricingPage() {
  // The demo site does not show plans or prices (the middleware redirects too).
  if (DEMO_MODE) redirect("/dashboard");
  return (
    <div className="flex min-h-screen flex-col">
      <NavHeader />

      <main className="flex-1">
        <section className="container mx-auto px-4 py-16 md:py-24">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <h1 className="mb-4 text-4xl font-bold tracking-tight">
              Choose Your Plan
            </h1>
            <p className="text-lg text-muted-foreground">
              Start with a free trial. Upgrade anytime as your needs grow.
            </p>
          </div>

          {/* Plan Cards */}
          <div className="mx-auto mb-16 grid max-w-5xl gap-6 md:grid-cols-3">
            {plans.map((plan) => (
              <Card
                key={plan.name}
                className={
                  plan.popular ? "border-primary shadow-md relative" : ""
                }
              >
                {plan.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge>Most Popular</Badge>
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-xl">{plan.name}</CardTitle>
                  <CardDescription>{plan.description}</CardDescription>
                  <div className="pt-4">
                    <span className="text-5xl font-bold">{plan.price}</span>
                    <span className="text-muted-foreground">
                      {plan.period}
                    </span>
                  </div>
                </CardHeader>
                <CardContent>
                  <Button
                    className="mb-6 w-full"
                    variant={plan.popular ? "default" : "outline"}
                    asChild
                  >
                    <Link href="/login">{plan.cta}</Link>
                  </Button>
                  <ul className="space-y-2">
                    {Object.entries(plan.features).map(([key, value]) => (
                      <li key={key} className="flex items-start gap-2 text-sm">
                        {value === false ? (
                          <Minus className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        )}
                        <span
                          className={
                            value === false ? "text-muted-foreground" : ""
                          }
                        >
                          {key}
                          {typeof value === "string" && (
                            <span className="ml-1 text-muted-foreground">
                              — {value}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Feature Comparison Table (desktop) */}
          <div className="mx-auto max-w-5xl overflow-x-auto">
            <h2 className="mb-6 text-center text-2xl font-bold">
              Feature Comparison
            </h2>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b">
                  <th className="py-3 text-left font-medium text-muted-foreground">
                    Feature
                  </th>
                  {plans.map((p) => (
                    <th key={p.name} className="py-3 text-center font-semibold">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {featureRows.map((row) => (
                  <tr key={row} className="border-b">
                    <td className="py-3 font-medium">{row}</td>
                    {plans.map((p) => {
                      const val =
                        p.features[row as keyof typeof p.features];
                      return (
                        <td key={p.name} className="py-3 text-center">
                          {val === true ? (
                            <Check className="mx-auto h-4 w-4 text-primary" />
                          ) : val === false ? (
                            <Minus className="mx-auto h-4 w-4 text-muted-foreground" />
                          ) : (
                            <span className="text-muted-foreground">
                              {val}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
