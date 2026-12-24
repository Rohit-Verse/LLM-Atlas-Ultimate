import { AccessNoticeMount } from "@/components/billing/access-notice-mount";
import { CatalogHeal } from "@/components/catalog/catalog-heal-mount";
import { CatalogScope } from "@/components/catalog/catalog-scope";
import { CommandPalette } from "@/components/command-palette";
import { ConnectKeyDialog } from "@/components/keys/connect-key-dialog";
import { Content, Root } from "@/components/page/root";
import { Shortcuts } from "@/components/shortcuts";
import { getCatalogSnapshot } from "@/lib/catalog/store";

/**
 * The frame of Chat and Code: the whole window, and nothing of the rest of
 * Atlas around it. Each brings its own list for the left side.
 */
export default async function FocusLayout({ children }: { children: React.ReactNode }) {
  const snapshot = await getCatalogSnapshot();
  return (
    <Root>
      <CatalogScope snapshot={snapshot}>
        <div className="flex h-dvh w-full overflow-hidden bg-background">
          <Content>{children}</Content>
        </div>
        <CommandPalette />
        <Shortcuts />
        <CatalogHeal />
        <ConnectKeyDialog />
        <AccessNoticeMount />
      </CatalogScope>
    </Root>
  );
}
