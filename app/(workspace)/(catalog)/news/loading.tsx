import { Page } from "@/components/page/page";
import { Skeleton } from "@/components/ui/skeleton";

export default function NewsLoading() {
  return (
    <Page title="News" heading="News" about="What changed in AI.">
      <span role="status" className="sr-only">
        Loading the news
      </span>
      <div aria-hidden className="grid items-center gap-6 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Skeleton className="h-52 rounded-xl md:h-[18.75rem]" />
        <div className="grid gap-3">
          <Skeleton className="h-7" />
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4" />
        </div>
      </div>
    </Page>
  );
}
