"use client";

import { Group } from "@/components/settings/parts";

const KEYS: { title: string; keys: [what: string, keys: string][] }[] = [
  {
    title: "Everywhere",
    keys: [
      ["Search, or ask Atlas", "Ctrl K"],
      ["Ask Atlas beside the page", "Ctrl J"],
      ["New chat, or new task in Code", "Ctrl Shift O"],
      ["Show or hide the menu", "Ctrl B"],
      ["These shortcuts", "Ctrl /"],
    ],
  },
  {
    title: "Chat and Code",
    keys: [
      ["Send", "Enter"],
      ["New line", "Shift Enter"],
      ["Change the last message", "↑"],
      ["Stop", "Esc"],
      ["Browser", "Ctrl Shift B"],
      ["Files", "Ctrl Shift F"],
      ["Changes, in Code", "Ctrl Shift D"],
      ["Terminal, in Code", "Ctrl `"],
    ],
  },
  {
    title: "News",
    keys: [
      ["Next and previous story", "J K"],
      ["Open the story", "Enter"],
      ["Open it at its source", "Shift Enter"],
      ["Save it", "S"],
      ["Search", "/"],
      ["Only verified stories", "V"],
    ],
  },
];

export function ShortcutsSection() {
  return (
    <>
      <p className="text-sm text-soft">On a Mac, use ⌘ in place of Ctrl.</p>
      {KEYS.map((g) => (
        <Group key={g.title} title={g.title}>
          <dl>
            {g.keys.map(([what, keys]) => (
              <div key={what} className="flex items-center justify-between gap-4 py-1.5 text-sm">
                <dt>{what}</dt>
                <dd className="flex gap-1">
                  {keys.split(" ").map((k) => (
                    <kbd key={k} className="min-w-6 rounded border border-border bg-surface-2 px-1.5 py-0.5 text-center font-sans text-xs text-soft">
                      {k}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </Group>
      ))}
    </>
  );
}
