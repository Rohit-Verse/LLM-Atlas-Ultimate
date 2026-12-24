import type { Metadata } from "next";
import { CodeShell } from "@/components/code/shell";
import { Root } from "@/components/page/root";

export const metadata: Metadata = {
  title: "Atlas Code",
  description:
    "Describe what you want built. Atlas writes the code, runs it, checks it and shows you the result, in your browser or in a folder on your computer.",
};

/** The list beside every page of Code lives here, so moving between tasks does not rebuild it. */
export default function CodeLayout({ children }: { children: React.ReactNode }) {
  return (
    <Root>
      <CodeShell>{children}</CodeShell>
    </Root>
  );
}
