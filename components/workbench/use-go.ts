"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Carry } from "@/lib/chat/carry";
import { navigateTo } from "@/lib/nav/document-routes";
import { askSurface, surfaceApi, type SurfaceId } from "@/lib/workbench/surfaces";

const HOME: Record<SurfaceId, string> = { chat: "/chat", code: "/code" };

/** Go somewhere in Atlas, the shortest way there is. */
export function useGo() {
  const router = useRouter();
  return React.useMemo(() => {
    const go = (href: string) => {
      const chat = /^\/chat\/([^/?#]+)$/.exec(href);
      const api = chat && surfaceApi("chat");
      // A chat opened inside Chat is no new page.
      if (api) api.open(decodeURIComponent(chat[1]));
      else navigateTo(href, router.push);
    };
    return {
      go,
      startNew: (surface: SurfaceId, text?: string, carry?: Carry) => {
        if (!askSurface(surface, { text, carry })) go(HOME[surface]);
      },
    };
  }, [router]);
}
