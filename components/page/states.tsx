"use client";

import * as React from "react";
import { CircleAlert, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Nothing to show, and what to do about it. */
export function Empty({
  icon: Icon,
  title,
  children,
  actions,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid justify-items-center gap-1.5 px-4 py-10 text-center", className)}>
      {Icon && <Icon className="mb-1 size-5 text-muted-foreground" aria-hidden />}
      <h3 className="text-body font-semibold">{title}</h3>
      {children && <p className="max-w-[46ch] text-pretty text-sm text-muted-foreground">{children}</p>}
      {actions && <div className="mt-2.5 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

/** Something broke: that the work is safe, a way on, and the details for whoever asks. */
export function Broken({
  title = "This page could not load",
  children = "Your work is saved in this browser. Try again, or go back to where you were.",
  error,
  onRetry,
  actions,
  className,
}: {
  title?: string;
  children?: React.ReactNode;
  error?: (Error & { digest?: string }) | string | null;
  onRetry?: () => void;
  actions?: React.ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = React.useState<boolean | null>(null);
  const copy = async () => {
    const said = typeof error === "string" ? error : [error?.message, error?.digest && `Reference ${error.digest}`, error?.stack].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(`${window.location.pathname}\n${said}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div role="alert" className={className}>
      <Empty
        icon={CircleAlert}
        title={title}
        actions={
          <>
            {onRetry && (
              <Button size="sm" variant="primary" onClick={onRetry}>
                Try again
              </Button>
            )}
            {actions}
            {error && (
              <Button size="sm" onClick={() => void copy()}>
                {copied === null ? "Copy the details" : copied ? "Copied" : "The browser did not allow copying"}
              </Button>
            )}
          </>
        }
      >
        {children}
      </Empty>
    </div>
  );
}
