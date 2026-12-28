"use client";

import dynamic from "next/dynamic";
import { useMediaQuery } from "@/lib/hooks/use-media-query";

const Scenery = dynamic(() => import("@/components/relief/backdrop").then((m) => m.Scenery), { ssr: false });

/** The landscape beside the form for signing in. A phone has no room for it, so it is not fetched there. */
export function SignScenery() {
  const wide = useMediaQuery("(min-width: 1024px)");
  return wide ? <Scenery view="sign" /> : null;
}
