"use client";

import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface ContextMenuItem {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
  destructive?: boolean;
  /** Draw a separator above this item. */
  separated?: boolean;
  disabled?: boolean;
}

/**
 * Right-click (or long-press) a region for actions on it.
 *
 * Built on the dropdown menu already in the app rather than another Radix
 * package: an invisible trigger is moved to the pointer and the menu opens
 * from it, so keyboard handling, focus and dismissal are the dropdown's own.
 */
export function ContextMenu({
  items,
  children,
  className,
}: {
  items: ContextMenuItem[];
  children: React.ReactNode;
  className?: string;
}) {
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const press = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPress = () => {
    if (press.current) clearTimeout(press.current);
    press.current = null;
  };

  return (
    <div
      className={className}
      onContextMenu={(e) => {
        if (!items.length) return;
        e.preventDefault();
        // The innermost region owns the click: an enclosing menu (a whole
        // list around one row) would otherwise open too and close this one.
        e.stopPropagation();
        setAt({ x: e.clientX, y: e.clientY });
      }}
      // Long-press on touch, where there is no right button.
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (!t || !items.length) return;
        e.stopPropagation();
        press.current = setTimeout(() => setAt({ x: t.clientX, y: t.clientY }), 500);
      }}
      onTouchEnd={clearPress}
      onTouchMove={clearPress}
    >
      {children}
      <DropdownMenu open={!!at} onOpenChange={(o) => !o && setAt(null)} modal={false}>
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed size-0"
            style={{ left: at?.x ?? 0, top: at?.y ?? 0 }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={2} className="min-w-44">
          {items.map((item, i) => (
            <React.Fragment key={item.label}>
              {item.separated && i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(item.destructive && "text-danger focus:text-danger")}
              >
                {item.icon && <item.icon className="size-3.5" />}
                {item.label}
              </DropdownMenuItem>
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
