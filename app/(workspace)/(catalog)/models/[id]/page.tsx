import type { Metadata } from "next";
import NotFound from "@/app/not-found";
import { ModelPage } from "@/components/models/model-page";
import { Root } from "@/components/page/root";
import { notForLong } from "@/lib/built-ahead";
import { getCatalogSnapshot } from "@/lib/catalog/store";

type Params = { params: Promise<{ id: string }> };

/** Built when somebody first asks for one, and kept. */
export const generateStaticParams = () => [];

/** By its id, or by one it used to have: a link that was shared goes on working. */
async function find(params: Params["params"]) {
  const { id: raw } = await params;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    /* not encoded after all */
  }
  const { models, aliases } = await getCatalogSnapshot({ start: false });
  return models.find((m) => m.id === id) ?? models.find((m) => m.id === aliases[id]);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const model = await find(params);
  return model ? { title: model.name, description: `What ${model.name} costs, how much it reads at once, and how it scores.` } : { title: "Model not found", robots: { index: false } };
}

export default async function OneModelPage({ params }: Params) {
  const model = await find(params);
  // It may have come out since this server last looked.
  if (!model) {
    await notForLong();
    // Shown and not thrown: in a page that is built ahead React reports what is thrown as a fault.
    return (
      <Root>
        <NotFound />
      </Root>
    );
  }
  return (
    <Root>
      <ModelPage model={model} />
    </Root>
  );
}
