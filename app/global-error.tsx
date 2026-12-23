"use client";

import "./globals.css";
import { ErrorPage } from "@/components/page/error-page";

/** When the outermost layout itself failed: a page of its own, with nothing around it. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" className="dark">
      <body className="grid min-h-screen">
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
