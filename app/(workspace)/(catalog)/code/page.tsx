import { Suspense } from "react";
import { CodeHome } from "@/components/code/home";

export default function CodePage() {
  return (
    <Suspense>
      <CodeHome />
    </Suspense>
  );
}
