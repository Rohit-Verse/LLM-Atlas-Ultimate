import { HomeFooter } from "@/components/home/footer";
import { HomeHeader } from "@/components/home/header";
import { Content } from "@/components/page/root";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen bg-background">
      <HomeHeader />
      <main>
        <Content>{children}</Content>
      </main>
      <HomeFooter />
    </div>
  );
}
