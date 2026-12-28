import "server-only";
import { unstable_cache } from "next/cache";

const passing = unstable_cache(async () => true, ["home-not-for-long"], { revalidate: 5 });

/**
 * A page is built ahead and kept for a while, except when what it was built
 * from is only a beginning: a new version starts with the models and the empty
 * news of its bundle. Such a page reads this, and Next does it over at the next
 * visit instead of keeping it.
 */
export async function notForLong(): Promise<void> {
  await passing();
}
