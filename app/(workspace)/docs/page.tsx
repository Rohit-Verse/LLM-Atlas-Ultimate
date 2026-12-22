import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Github, Terminal } from "lucide-react";
import { Reveal } from "@/components/motion/reveal";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export const metadata: Metadata = { title: "Docs & Help" };

const SECTIONS = [
  {
    title: "Quickstart",
    body: "Clone the repo, copy .env.example to .env.local, add a provider key, and run npm run dev.",
    icon: Terminal,
  },
  {
    title: "Concepts",
    body: "The shared substrate: one catalog, one cost engine, one router, and one agent core that Chat, Code and Ask Atlas all run on.",
    icon: BookOpen,
  },
  {
    title: "Contributing",
    body: "MIT-licensed. See CONTRIBUTING.md for the workflow and SECURITY.md for the threat model.",
    icon: Github,
  },
];

export default function Page() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
      <Reveal>
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Docs &amp; Help
        </h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          LLM Atlas is open-source and self-hostable. This page is a short
          index; the technical docs live in the repository, in{" "}
          <code className="text-action">docs/</code> and{" "}
          <code className="text-action">PROJECT_OVERVIEW.md</code>.
        </p>
      </Reveal>
      <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {SECTIONS.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.08}>
            <Card interactive className="h-full">
              <CardContent className="pt-6">
                <s.icon className="mb-3 size-5 text-action" />
                <h2 className="font-display text-base font-semibold">
                  {s.title}
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground">{s.body}</p>
              </CardContent>
            </Card>
          </Reveal>
        ))}
      </div>
      <Reveal delay={0.2} className="mt-10">
        <Button asChild variant="link">
          <Link href="/">
            Back to overview <ArrowRight className="size-4" />
          </Link>
        </Button>
      </Reveal>
    </div>
  );
}
