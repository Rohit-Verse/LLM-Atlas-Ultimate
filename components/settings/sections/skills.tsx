"use client";

/** What Atlas knows how to do, and the bundles that bring more of it. */

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Group, Item, Lead, List, Problem, Skeletons, SwitchRow } from "@/components/settings/parts";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { listConnectors } from "@/lib/mcp/registry";
import { describeInstall, findConflicts, isPluginError, parsePluginManifest, type InstallConflict, type PluginContents } from "@/lib/plugins/manifest";
import { installPlugin, listPlugins, uninstallPlugin, type InstalledPlugin } from "@/lib/plugins/registry";
import { isParseError, toSkillMd, type Skill } from "@/lib/skills/parse";
import { deleteSkill, listSkills, restoreBuiltinSkills, saveSkillMd, setSkillEnabled } from "@/lib/skills/registry";
import { useSettingsStore } from "@/lib/store/settings-store";

const NEW_SKILL = `---
name: My skill
description: Use when … (one line that tells Atlas when this applies)
---

Write here how it should be done.
`;

const AREA =
  "w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-relaxed outline-none placeholder:text-faint focus:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/40";

export function SkillsSection() {
  const on = useSettingsStore((s) => s.skills);
  const toggle = useSettingsStore((s) => s.toggle);
  const [skills, setSkills] = React.useState<Skill[] | null>(null);
  const [editing, setEditing] = React.useState<{ id?: string; text: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [doomed, setDoomed] = React.useState<Skill | null>(null);
  const read = React.useCallback(() => void listSkills().then(setSkills, () => setSkills([])), []);
  React.useEffect(read, [read]);

  if (!skills) return <Skeletons />;

  if (editing)
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void saveSkillMd(editing.text, { id: editing.id }).then((r) => {
            if (isParseError(r)) return setError(r.error);
            setEditing(null);
            setError(null);
            read();
          });
        }}
      >
        <Lead>The first lines say its name and when it applies. Atlas reads the rest only when it needs the skill.</Lead>
        <textarea autoFocus aria-label="The skill" value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} spellCheck={false} rows={15} className={AREA} />
        {error && <Problem>{error}</Problem>}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              setEditing(null);
              setError(null);
            }}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Save the skill
          </Button>
        </div>
      </form>
    );

  return (
    <>
      <Lead>A skill teaches Atlas how to do a job your way. Atlas picks one up when it fits, or type / in a chat to choose it. Only add skills you wrote or trust: Atlas does what they say.</Lead>
      <SwitchRow label="Use skills" on={on} onChange={() => toggle("skills")} />
      <List>
        {skills.map((s) => (
          <Item key={s.id} name={s.name} note={s.description} dim={!s.enabled}>
            <Button size="sm" variant="ghost" aria-label={`Change ${s.name}`} onClick={() => setEditing({ id: s.id, text: toSkillMd(s) })}>
              Change
            </Button>
            <IconButton label={`Delete ${s.name}`} onClick={() => setDoomed(s)}>
              <Trash2 />
            </IconButton>
            <Switch checked={s.enabled} aria-label={`Use ${s.name}`} onCheckedChange={(v) => void setSkillEnabled(s.id, v).then(read)} />
          </Item>
        ))}
      </List>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEditing({ text: NEW_SKILL })}>Write a skill</Button>
        <Button variant="ghost" title="Your own skills stay" onClick={() => void restoreBuiltinSkills().then(read).then(() => toast("Atlas's own skills are back as they came"))}>
          Bring back Atlas&apos;s own
        </Button>
      </div>
      <Bundles onChange={read} />
      <ConfirmDialog
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(null)}
        title="Delete this skill?"
        description={doomed?.source === "builtin" ? `“${doomed.name}” came with Atlas. You can bring it back later.` : `“${doomed?.name}” is gone for good then.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (doomed) void deleteSkill(doomed.id).then(read);
          setDoomed(null);
        }}
      />
    </>
  );
}

/**
 * A bundle brings skills, which Atlas follows, and connectors, which it may
 * call. So it is read out first, with what it would replace, and nothing is
 * written before the second click.
 */
function Bundles({ onChange }: { onChange: () => void }) {
  const [installed, setInstalled] = React.useState<InstalledPlugin[]>([]);
  const [text, setText] = React.useState<string | null>(null);
  const [found, setFound] = React.useState<{ plugin: PluginContents; replaces: InstallConflict[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const read = React.useCallback(() => void listPlugins().then(setInstalled, () => setInstalled([])), []);
  React.useEffect(read, [read]);
  const changed = () => {
    read();
    onChange();
  };

  const look = async () => {
    const plugin = parsePluginManifest(text ?? "");
    if (isPluginError(plugin)) return setError(plugin.error);
    const [skills, connectors] = await Promise.all([listSkills(), listConnectors()]);
    setError(null);
    setFound({ plugin, replaces: findConflicts(plugin, { skills, connectors }) });
  };
  const install = async () => {
    if (!found) return;
    const r = await installPlugin(found.plugin);
    if (isPluginError(r)) return setError(r.error);
    setFound(null);
    setText(null);
    // Said when only part of it arrived.
    setError(r.failures.length ? `“${r.plugin.name}” is installed, but not all of it: ${r.failures.join("; ")}` : null);
    changed();
  };

  return (
    <Group title="Bundles">
      <p className="text-xs text-muted-foreground">Several skills and connectors in one file, added and removed together.</p>
      <div className="mt-2 space-y-3">
        <List>
          {installed.map((p) => (
            <Item key={p.id} name={p.name} note={p.description}>
              <Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => void uninstallPlugin(p.id).then(changed)}>
                Remove
              </Button>
            </Item>
          ))}
        </List>
        {found ? (
          <div className="space-y-3 text-sm">
            <p>
              <span className="font-medium">{found.plugin.manifest.name}</span> adds {describeInstall(found.plugin)}: {[...found.plugin.skills, ...found.plugin.connectors].map((x) => x.name).join(", ")}.
              {found.plugin.connectors.length > 0 && ` It lets Atlas call ${found.plugin.connectors.map((c) => c.url).join(", ")}.`}
            </p>
            {found.replaces.length > 0 && <Problem>It replaces what you have: {found.replaces.map((c) => c.existing).join(", ")}. Removing the bundle later removes those too.</Problem>}
            <p className="text-soft">Nobody has checked this file. Add it only if you trust where it came from.</p>
            {error && <Problem>{error}</Problem>}
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void install()}>
                Add the bundle
              </Button>
              <Button variant="ghost" onClick={() => setFound(null)}>
                Back
              </Button>
            </div>
          </div>
        ) : text === null ? (
          <Button size="sm" onClick={() => setText("")}>
            Add a bundle
          </Button>
        ) : (
          <div className="space-y-3">
            <textarea autoFocus aria-label="The bundle's file" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={7} placeholder="Paste the bundle's file here. It starts with {" className={AREA} />
            {error && <Problem>{error}</Problem>}
            <div className="flex gap-2">
              <Button size="sm" disabled={!text.trim()} onClick={() => void look()}>
                See what it adds
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setText(null);
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
        {text === null && !found && error && <Problem>{error}</Problem>}
      </div>
    </Group>
  );
}
