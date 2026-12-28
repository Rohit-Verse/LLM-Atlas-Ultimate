import type { Metadata } from "next";
import { CatalogSyncCard } from "@/components/admin/catalog-sync-card";
import { PlanGrantsCard } from "@/components/admin/plan-grants-card";
import { Page } from "@/components/page/page";
import { getProfile } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

/** For admins only: `layout.tsx` sends everybody else away before this is drawn. */
export default async function AdminPage() {
  const profile = await getProfile();
  return (
    <Page title="Admin" heading="Admin" about={`Signed in as ${profile?.display_name?.trim() || profile?.email || "an admin"}.`} narrow>
      <div className="space-y-4">
        <CatalogSyncCard />
        <PlanGrantsCard />
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Nobody can make themselves an admin from the app. The first one is named in the Supabase SQL editor, in <code className="font-mono text-xs">profiles.role</code>.
      </p>
    </Page>
  );
}
