import type { Metadata } from "next";
import { Inter, Fraunces } from "next/font/google";
import "./globals.css";
import { DemoBanner } from "@/components/demo-banner";
import { ThemeProvider } from "@/components/theme-provider";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  style: ["normal", "italic"],
  weight: ["300", "400", "500", "600"],
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://iclawagent.com"
  ),
  title: "iClawAgent — An isolated AI agent for every member of your team",
  description:
    "Provision, manage and audit a fleet of isolated OpenClaw agent instances from one console, one instance per member.",
  keywords: ["OpenClaw", "AI agent", "Telegram bot", "LLM", "OpenAI", "Gemini"],
  other: {
    "theme-color": "#1c1917",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${fraunces.variable} font-sans antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <DemoBanner />
        </ThemeProvider>
      </body>
    </html>
  );
}
