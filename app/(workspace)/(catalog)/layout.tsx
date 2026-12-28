import { CatalogScope } from "@/components/catalog/catalog-scope";
import { notForLong } from "@/lib/built-ahead";
import { catalogHref } from "@/lib/catalog/fetch";
import { getCatalogSnapshot } from "@/lib/catalog/store";

/**
 * Every page beneath is built ahead, with the models of that moment, and comes
 * from the server nearest to who asks. After this many seconds the next visit
 * has it built anew, and still gets the one there is at once. The page itself
 * looks for a newer list of models once it is open.
 */
export const revalidate = 900;

/**
 * The catalog boundary: every route beneath here reads the model catalog.
 *
 * A route group, so none of this shows up in a URL: `/chat` is still `/chat`.
 * It is deliberately not the workspace layout, as `/account` and `/admin` show
 * no models at all.
 *
 * The list is not in the page. It is 300 kB that would come again with each step
 * from page to page; the browser fetches it once, by its version. Reading it
 * here also puts it where the components find it while the page is written, and
 * starts the daily sync when it has grown old.
 */
export default async function CatalogLayout({ children }: { children: React.ReactNode }) {
  const snapshot = await getCatalogSnapshot();
  if (snapshot.origin === "baseline") await notForLong();
  return (
    <>
      {/* Asked for while the scripts are still coming. */}
      <link rel="preload" as="fetch" crossOrigin="anonymous" href={catalogHref(snapshot.version)} />
      <CatalogScope version={snapshot.version}>{children}</CatalogScope>
    </>
  );
}
