import { AtlasMark } from "@/components/brand/logo";
import { MenuLink } from "@/components/nav/app-link";

const LINKS = [
  ["Chat", "/chat"],
  ["Code", "/code"],
  ["Models", "/models"],
  ["Compare", "/compare"],
  ["News", "/news"],
  ["Learn", "/learn"],
  ["API", "/router"],
  ["Help", "/models?ask=help"],
] as const;

export function HomeFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-[70rem] flex-wrap items-center gap-x-5 gap-y-1 px-4 py-6 text-sm text-muted-foreground sm:px-8">
        <span className="mr-auto inline-flex items-center gap-2">
          <AtlasMark size={18} /> LLM Atlas, open source under the MIT License
        </span>
        <nav aria-label="Pages" className="flex flex-wrap gap-x-5">
          {LINKS.map(([label, href]) => (
            <MenuLink key={href} href={href} className="py-2 hover:text-foreground">
              {label}
            </MenuLink>
          ))}
        </nav>
      </div>
    </footer>
  );
}
