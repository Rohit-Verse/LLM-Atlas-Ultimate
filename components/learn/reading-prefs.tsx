"use client";

import { ALargeSmall } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { useLearnStore, type ReadingPrefs } from "@/lib/store/learn-store";

export const MEASURE_CLASS: Record<ReadingPrefs["measure"], string> = { comfortable: "max-w-[68ch]", wide: "" };
export const SIZE_CLASS: Record<ReadingPrefs["size"], string> = { s: "text-body", m: "text-[1.0625rem] leading-[1.7]", l: "text-[1.1875rem] leading-[1.7]" };

/** How large the text is and how long its lines are, for every lesson. */
export function ReadingPrefsMenu() {
  const prefs = useLearnStore((s) => s.readingPrefs);
  const set = useLearnStore((s) => s.setReadingPrefs);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span>
          <IconButton label="Text size" className="size-9">
            <ALargeSmall />
          </IconButton>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-64 gap-3 text-sm">
        <Segmented
          label="Text size"
          value={prefs.size}
          onChange={(size) => set({ size })}
          options={[
            { value: "s", label: "Small" },
            { value: "m", label: "Normal" },
            { value: "l", label: "Large" },
          ]}
          className="flex [&_button]:px-2"
        />
        <Segmented
          label="Length of a line"
          value={prefs.measure}
          onChange={(measure) => set({ measure })}
          options={[
            { value: "comfortable", label: "Short lines" },
            { value: "wide", label: "Long lines" },
          ]}
          className="flex [&_button]:px-2"
        />
      </PopoverContent>
    </Popover>
  );
}
