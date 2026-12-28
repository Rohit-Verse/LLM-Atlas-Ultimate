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
    <footer>
      <div className="mx-auto flex max-w-[96rem] flex-wrap items-center gap-x-5 gap-y-1 px-4 py-8 text-sm text-muted-foreground sm:px-8 lg:px-16">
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
