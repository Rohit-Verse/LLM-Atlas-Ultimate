import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Mona_Sans } from "next/font/google";
import "./globals.css";
// The highlight.js theme lives in components/markdown.tsx, next to the
// rehype-highlight plugin that needs it, so it ships only with the routes that
// actually render markdown rather than on every page including the landing.
import { Providers } from "@/components/providers";
import { EARLY_SCRIPT } from "@/lib/early-script";
import { THEME_SCRIPT } from "@/lib/theme-script";
import { cn } from "@/lib/utils";

// One family for everything. Titles are the same letters drawn wider (see
// `.font-display`), so the page loads one file and not three.
const sans = Mona_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  axes: ["wdth"],
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://llmatlas.xyz";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "LLM Atlas: every AI model, on one map",
    template: "%s · LLM Atlas",
  },
  description:
    "Ask a question, compare the answers, or build an app, with every major AI model. Free to start, no account needed.",
  keywords: [
    "LLM",
    "AI",
    "model leaderboard",
    "AI cost calculator",
    "multi-model compare",
    "agentic coding",
    "open source AI workspace",
  ],
  authors: [{ name: "LLM Atlas" }],
  openGraph: {
    title: "LLM Atlas: every AI model, on one map",
    description:
      "Ask a question, compare the answers, or build an app, with every major AI model.",
    url: siteUrl,
    siteName: "LLM Atlas",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "LLM Atlas",
    description:
      "Ask a question, compare the answers, or build an app, with every major AI model.",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#071216" },
    { media: "(prefers-color-scheme: light)", color: "#F2F7F7" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(sans.variable, mono.variable)}
    >
      <body
        suppressHydrationWarning
        className="min-h-screen bg-background font-sans text-foreground"
      >
        <script dangerouslySetInnerHTML={{ __html: `${THEME_SCRIPT};${EARLY_SCRIPT}` }} />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
