import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";

/** For a story that is gone, or that this server does not have yet. */
export function NoStory() {
  return (
    <Page title="News">
      <Empty
        title="This story is no longer here"
        actions={
          <Button asChild>
            <AppLink href="/news">See today’s news</AppLink>
          </Button>
        }
      >
        Stories are kept for two weeks.
      </Empty>
    </Page>
  );
}
