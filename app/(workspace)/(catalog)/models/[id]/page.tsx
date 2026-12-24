import type { Metadata } from "next";
import { AppLink as Link } from "@/components/nav/app-link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ModelDetail } from "@/components/leaderboard/model-detail";
import { getCatalogSnapshot } from "@/lib/catalog/store";

type Params = { params: Promise<{ id: string }> };

/** By its id, or by one it used to have: a link that was shared goes on working. */
async function find(params: Params["params"]) {
  const { id: raw } = await params;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    /* not encoded after all */
  }
  const { models, aliases } = await getCatalogSnapshot();
  return models.find((m) => m.id === id) ?? models.find((m) => m.id === aliases[id]);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const model = await find(params);
  return model ? { title: model.name, description: `What ${model.name} costs, how much it reads at once, and how it scores.` } : { title: "Model not found" };
}

export default async function ModelPage({ params }: Params) {
  const model = await find(params);
  if (!model) notFound();
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:py-10">
      <Link href="/models" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden />
        All models
      </Link>
      <ModelDetail model={model} />
    </div>
  );
}
