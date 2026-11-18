import type { Metadata } from "next";
import { OAuthCallback } from "@/components/chat/oauth-callback";

export const metadata: Metadata = {
  title: "Connecting",
  robots: { index: false, follow: false },
};

/** Where a connector's sign-in page sends the browser back. See `lib/mcp/oauth.ts`. */
export default function OAuthCallbackPage() {
  return <OAuthCallback />;
}
