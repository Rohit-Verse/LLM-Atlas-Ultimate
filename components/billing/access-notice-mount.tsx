"use client";

import dynamic from "next/dynamic";
import { useAccessNotice } from "@/lib/billing/access-notice";

// Every workspace page carries this, and almost none ever shows it, so the
// dialog itself loads the first time there is something to say.
const AccessNoticeDialog = dynamic(() => import("./access-notice-dialog").then((m) => m.AccessNoticeDialog), { ssr: false });

export function AccessNoticeMount() {
  return useAccessNotice((s) => s.notice !== null) ? <AccessNoticeDialog /> : null;
}
