import { LandingNav } from "@/components/landing/landing-nav";
import { Footer } from "@/components/landing/footer";
import { Content } from "@/components/page/root";

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-h-screen bg-background">
      <LandingNav />
      <main>
        <Content>{children}</Content>
      </main>
      <Footer />
    </div>
  );
}
