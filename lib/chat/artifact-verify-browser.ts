"use client";

import { errorClientScript, storageStubScript } from "./artifact-bridge";
import { needsTransform, type VerifyTarget } from "./artifact-doc";
import { withRuntime } from "./artifact-runtime-load";
import { verifyArtifact, type VerifyResult } from "./artifact-verify";
import { runArtifactDoc } from "./artifact-verify-frame";
import type { Transform } from "./artifact-bundle";
import { watchScript } from "@/lib/browser/bridge/script";
import { tryOutScript } from "./page-tryout";

/**
 * The browser end of verification: pick the head, load Babel if needed, run.
 *
 * Exists so the component does not have to know any of that. It is three
 * decisions, each with a reason the call site should not have to carry:
 *
 *  - The head is the error shim plus the **stub** storage, never the real
 *    bridge. Verification renders the artifact; it must not be able to rewrite
 *    the state that artifact had saved. And the page is used, not only opened.
 *  - Babel is imported only for a module entry, so a chat that renders HTML
 *    never downloads 3MB to check it.
 *  - `runArtifactDoc` rather than a fresh runner, so concurrent verifications
 *    queue instead of stacking three heavy frames at once.
 *  - It gets its libraries the way the pane does. On a local address a frame
 *    cannot fetch them, and every page with a web font or a chart used to be
 *    "impossible to try out" there while it ran beside the chat.
 */
export async function verifyArtifactInBrowser(
  target: VerifyTarget,
  origin: string,
): Promise<VerifyResult | null> {
  const head = errorClientScript() + storageStubScript() + watchScript() + tryOutScript();
  const transform = needsTransform(target.entry, target.artifact.type, target.files)
    ? ((await import("@babel/standalone")).transform as unknown as Transform)
    : undefined;
  return verifyArtifact({ target, origin, head, transform }, async (built) => {
    const doc = await withRuntime(built, origin);
    return { ...(await runArtifactDoc(doc)), doc };
  });
}
