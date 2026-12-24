"use client";

import * as React from "react";
import { Monitor, MoveHorizontal, Smartphone, Tablet, type LucideIcon } from "lucide-react";
import type { ScreenSize } from "@/components/browser/use-pages";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";

/** In CSS pixels: an ordinary laptop, a tablet held upright, and a phone. */
export const SCREEN_WIDTH: Record<Exclude<ScreenSize, "full">, number> = { desktop: 1280, tablet: 768, phone: 390 };

const SIZES: Record<ScreenSize, { label: string; icon: LucideIcon }> = {
  full: { label: "As wide as here", icon: MoveHorizontal },
  desktop: { label: "Desktop", icon: Monitor },
  tablet: { label: "Tablet", icon: Tablet },
  phone: { label: "Phone", icon: Smartphone },
};

/** Which screen a page is shown for. The button wears the one that is chosen. */
export function SizeMenu({ size, onSize }: { size: ScreenSize; onSize: (size: ScreenSize) => void }) {
  const Icon = SIZES[size].icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <span>
          <IconButton label="Screen size" on={size !== "full" || undefined}>
            <Icon />
          </IconButton>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuRadioGroup value={size} onValueChange={(v) => onSize(v as ScreenSize)}>
          {(Object.keys(SIZES) as ScreenSize[]).map((id) => (
            <DropdownMenuRadioItem key={id} value={id}>
              <span className="flex-1">{SIZES[id].label}</span>
              {id !== "full" && <span className="tnum text-xs text-muted-foreground">{SCREEN_WIDTH[id]} px</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
