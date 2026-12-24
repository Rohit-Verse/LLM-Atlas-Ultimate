import { AccessNoticeMount } from "@/components/billing/access-notice-mount";
import { CatalogHeal } from "@/components/catalog/catalog-heal-mount";
import { Root } from "@/components/page/root";
import { Overlays } from "@/components/workbench/overlays";
import { Frame } from "@/components/workbench/frame";
import { AskMount } from "@/components/ask/ask-mount";

/**
 * Every page of Atlas but the home page, the prices and the sign-in: one menu,
 * and what can be opened over any of them. What is loaded here is loaded by
 * every page, so nothing in it may import the chat or code stores, the model
 * catalog or framer-motion; those come with `next/dynamic`, when they are used.
 */
export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <Root>
      <Frame beside={<AskMount />}>{children}</Frame>
      <Overlays />
      <CatalogHeal />
      <AccessNoticeMount />
    </Root>
  );
}
