"use client";

import * as React from "react";
import {
  AppWindow,
  Blocks,
  Brain,
  Check,
  FileDown,
  FoldVertical,
  Folder,
  Globe,
  ListChecks,
  Paperclip,
  Plus,
  Settings2,
  Sparkles,
  SquarePen,
  SquareTerminal,
  Telescope,
  Users,
  VenetianMask,
} from "lucide-react";
import { PlanLock } from "@/components/billing/plan-lock";
import { ModelPicker } from "@/components/catalog/model-picker";
import { AttachmentChip } from "@/components/chat/attachments";
import { BoxNotice, Chip, ComposerBox, type Completion } from "@/components/conversation/composer-box";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { lowestPlanWith } from "@/lib/billing/entitlements";
import { AUTO_FREE_MODEL_ID } from "@/lib/catalog/agent-tier";
import type { Attachment } from "@/lib/chat/types";
import type { Skill } from "@/lib/skills/parse";
import { useFeature } from "@/lib/store/entitlements-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { usePanels } from "@/lib/store/panels-store";
import type { WholeProject } from "@/lib/projects/join";
import { usePromptOffers } from "@/components/conversation/prompt-offers";
import { useSettingsStore } from "@/lib/store/settings-store";
import { useUIStore } from "@/lib/store/ui-store";

export interface ChatComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  running: boolean;
  onStop: () => void;
  placeholder: string;
  /** Changes when the caret should be here again. */
  focusKey: string;
  attachments: Attachment[];
  onFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  /** Files still being read. */
  reading: boolean;
  /** Nothing has been said yet. */
  fresh: boolean;
  project: Pick<WholeProject, "id" | "name"> | null;
  projects: readonly Pick<WholeProject, "id" | "name">[];
  onProject: (id: string | null) => void;
  skills: Skill[];
  onNewProject: () => void;
  editing: boolean;
  onEditLast: () => void;
  onCancelEdit: () => void;
  onVoice: () => void;
  onNew: () => void;
  /** Beside another page, where there is little room. */
  slim?: boolean;
  temporary: boolean;
  /** Into a chat that is not saved, or out of one. */
  onTemporary: () => void;
  /** Missing when there is nothing to save, or to summarise. */
  onExport?: () => void;
  /** Missing where there is nothing to go on with. */
  onCode?: () => void;
  onSummarise?: () => void;
  offline: boolean;
  /** "none": nothing here can answer yet. "model": this one needs the person's own key. */
  keyNeeded: "none" | "model" | null;
}

const MOST = 10;

/**
 * Chat's message box.
 *
 * What changes one conversation is behind the "+", and also behind "/". What
 * is switched on from there comes back as a chip that switches it off again,
 * so nothing is on without being seen. What is set once and for all lives in
 * Settings, and is not repeated here.
 */
export function ChatComposer(p: ChatComposerProps) {
  const settings = useSettingsStore();
  const { projects } = p;
  const prompts = usePromptOffers();
  const canResearch = useFeature("deepResearch");
  const modelId = useUIStore((s) => s.activeModelId);
  const setModel = useUIStore((s) => s.setActiveModel);
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const openSettings = usePanels((s) => s.openSettings);
  const pick = React.useRef<HTMLInputElement>(null);

  const research = settings.research && canResearch;
  const thinking = settings.reasoningEffort !== "off";
  const build = settings.agenticMode === "always";

  const flip = {
    web: () => settings.toggle("webSearch"),
    // Each an answer to the same question, what kind of turn this is.
    research: () => settings.set({ research: !research, ...(research ? {} : { agenticMode: "auto", council: false }) }),
    council: () => settings.set({ council: !settings.council, ...(settings.council ? {} : { agenticMode: "auto", research: false }) }),
    build: () => settings.set({ agenticMode: build ? "auto" : "always", ...(build ? {} : { research: false, council: false }) }),
    plan: () => settings.toggle("planMode"),
    think: () => settings.set({ reasoningEffort: thinking ? "off" : "high" }),
  };

  const commands: Completion[] = [
    { id: "web", label: "/web", hint: settings.webSearch ? "Stop using the web" : "Look things up on the web when it helps", icon: <Globe />, run: flip.web },
    ...(canResearch ? [{ id: "research", label: "/research", hint: "Read many sources and write it up", icon: <Telescope />, run: flip.research }] : []),
    { id: "council", label: "/council", hint: "Ask several models, and get one answer from theirs", icon: <Users />, run: flip.council },
    { id: "plan", label: "/plan", hint: "See a plan before anything is done", icon: <ListChecks />, run: flip.plan },
    { id: "think", label: "/think", hint: "Think longer, for hard questions", icon: <Brain />, run: flip.think },
    { id: "build", label: "/build", hint: "Build an app, with files and a preview", icon: <AppWindow />, run: flip.build },
    ...(p.onCode ? [{ id: "code", label: "/code", hint: "Continue this chat in Code, with its files", icon: <SquareTerminal />, run: p.onCode }] : []),
    { id: "new", label: "/new", hint: "Start a new chat", icon: <SquarePen />, run: p.onNew },
    { id: "temporary", label: "/temporary", hint: "A chat that is not saved", icon: <VenetianMask />, run: p.onTemporary },
    ...(p.onSummarise ? [{ id: "summarise", label: "/summarise", hint: "Sum up the start of this chat to make room", icon: <FoldVertical />, run: p.onSummarise }] : []),
    ...(p.onExport ? [{ id: "export", label: "/export", hint: "Save this chat as a web page", icon: <FileDown />, run: p.onExport }] : []),
    { id: "memory", label: "/memory", hint: "What Atlas remembers about you", icon: <Brain />, run: () => openSettings("memory") },
    { id: "skills", label: "/skills", hint: "What Atlas knows how to do", icon: <Sparkles />, run: () => openSettings("skills") },
    { id: "connectors", label: "/connectors", hint: "Your other services", icon: <Blocks />, run: () => openSettings("connectors") },
    { id: "settings", label: "/settings", hint: "How Atlas answers you", icon: <Settings2 />, run: () => openSettings() },
  ];
  const own: Completion[] = [
    ...p.skills.map((s) => ({ id: `skill:${s.id}`, label: s.name, hint: s.description, icon: <Sparkles />, insert: `Use the "${s.name}" skill:` })),
    ...prompts,
  ];

  const complete = (text: string, caret: number): { from: number; items: Completion[] } | null => {
    const typed = /^\s*\/([^\n]{0,40})$/.exec(text.slice(0, caret));
    if (!typed) return null;
    const q = typed[1].toLowerCase();
    return {
      from: caret - typed[1].length - 1,
      items: [...commands.filter((c) => c.id.startsWith(q)), ...own.filter((c) => c.label.toLowerCase().includes(q))].slice(0, q ? MOST : undefined),
    };
  };

  const chips = [
    ...p.attachments.map((a) => <AttachmentChip key={a.id} att={a} onRemove={() => p.onRemoveAttachment(a.id)} />),
    p.reading && (
      <Chip key="reading" busy>
        Reading the file
      </Chip>
    ),
    // Inside a chat its project is named in the bar above.
    p.fresh && p.project && (
      <Chip key="project" icon={<Folder />} onRemove={() => p.onProject(null)} removeLabel={`Leave ${p.project.name} out`}>
        {p.project.name}
      </Chip>
    ),
    p.temporary && (
      <Chip key="temporary" icon={<VenetianMask />} onRemove={p.onTemporary} removeLabel="Leave the temporary chat">
        Temporary chat
      </Chip>
    ),
    research && (
      <Chip key="research" icon={<Telescope />} onRemove={flip.research} removeLabel="Turn research off">
        Research
      </Chip>
    ),
    settings.council && (
      <Chip key="council" icon={<Users />} onRemove={flip.council} removeLabel="Ask one model only">
        Council
      </Chip>
    ),
    build && (
      <Chip key="build" icon={<AppWindow />} onRemove={flip.build} removeLabel="Turn building off">
        Build an app
      </Chip>
    ),
    settings.planMode && (
      <Chip key="plan" icon={<ListChecks />} onRemove={flip.plan} removeLabel="Turn planning first off">
        Plan first
      </Chip>
    ),
    thinking && (
      <Chip key="think" icon={<Brain />} onRemove={flip.think} removeLabel="Turn thinking longer off">
        Think longer
      </Chip>
    ),
    !settings.webSearch && (
      <Chip key="web" icon={<Globe />} onRemove={flip.web} removeLabel="Use the web again">
        No web
      </Chip>
    ),
  ].filter(Boolean);

  return (
    <>
      <input
        ref={pick}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (list.length) p.onFiles(list);
        }}
      />
      <ComposerBox
        value={p.value}
        onChange={p.onChange}
        onSend={p.onSend}
        running={p.running}
        onStop={p.onStop}
        placeholder={p.placeholder}
        label="Message"
        focusKey={p.focusKey}
        hasExtras={p.attachments.some((a) => !a.failed)}
        hold={p.reading ? "Reading the file" : undefined}
        tone={p.temporary ? "private" : "default"}
        complete={complete}
        onFiles={p.onFiles}
        onEditLast={p.running ? undefined : p.onEditLast}
        onEscape={() => {
          if (!p.editing) return false;
          p.onCancelEdit();
          return true;
        }}
        onVoice={p.onVoice}
        notice={<Notice {...p} onFreeModel={() => setModel(AUTO_FREE_MODEL_ID)} onAddKey={() => openKeys(true)} />}
        chips={chips.length > 0 && chips}
        left={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <span>
                <IconButton label="Add files and more" side="top" className="size-9 rounded-full">
                  <Plus className="!size-[18px]" />
                </IconButton>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-72">
              <DropdownMenuItem onSelect={() => pick.current?.click()}>
                <Paperclip /> Add files or pictures
              </DropdownMenuItem>
              {!p.slim && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Folder className="text-muted-foreground" />
                    <span className="shrink-0">Use a project</span>
                    <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{p.project?.name}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-60">
                    {projects.slice(0, 8).map((x) => (
                      <DropdownMenuItem key={x.id} onSelect={() => p.onProject(x.id)}>
                        <Folder /> <span className="min-w-0 flex-1 truncate">{x.name}</span>
                        {x.id === p.project?.id && <Check aria-label="In use" />}
                      </DropdownMenuItem>
                    ))}
                    {p.project && <DropdownMenuItem onSelect={() => p.onProject(null)}>No project</DropdownMenuItem>}
                    {(projects.length > 0 || p.project) && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => p.onNewProject()}>
                      <Plus /> New project
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuSeparator />
              <Mode icon={<Globe />} name="Search the web" on={settings.webSearch} onChange={flip.web} />
              {canResearch ? (
                <Mode icon={<Telescope />} name="Research" note="many sources" on={research} onChange={flip.research} />
              ) : (
                <div className="flex items-center gap-2.5 px-2.5 py-2 text-sm text-muted-foreground">
                  <Telescope className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1">Research</span>
                  <PlanLock plan={lowestPlanWith("deepResearch")} />
                </div>
              )}
              <Mode icon={<Users />} name="Council" note="several models" on={settings.council} onChange={flip.council} />
              <Mode icon={<ListChecks />} name="Plan first" note="you approve it" on={settings.planMode} onChange={flip.plan} />
              <Mode icon={<Brain />} name="Think longer" on={thinking} onChange={flip.think} />
              <Mode icon={<AppWindow />} name="Build an app" on={build} onChange={flip.build} />
              <DropdownMenuSeparator />
              <Mode icon={<VenetianMask />} name="Temporary chat" note="not saved" on={p.temporary} onChange={p.onTemporary} />
              <DropdownMenuItem onSelect={() => openSettings("connectors")}>
                <Blocks /> Connect your services
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        right={<ModelPicker quiet value={modelId} placeholder="Model" onChange={setModel} align="end" className={p.slim ? "max-w-[9rem]" : "max-w-[13rem]"} />}
      />
    </>
  );
}

/** One switch of the "+" menu. The note is for a name that does not say enough by itself. */
function Mode({ icon, name, note, on, onChange }: { icon: React.ReactNode; name: string; note?: string; on: boolean; onChange: () => void }) {
  return <DropdownMenuSwitchItem icon={icon} label={name} hint={note} checked={on} onCheckedChange={onChange} />;
}

/** What has to be known before the next message. One thing at a time, the one that matters most. */
function Notice(p: ChatComposerProps & { onAddKey: () => void; onFreeModel: () => void }) {
  if (p.editing) {
    return <BoxNotice actions={[{ label: "Cancel", onClick: p.onCancelEdit }]}>Editing your last message. The first version is kept too.</BoxNotice>;
  }
  if (p.offline) return <BoxNotice>You are offline. You can still read your chats. Messages are sent when you are back.</BoxNotice>;
  if (p.keyNeeded === "none") {
    return <BoxNotice actions={[{ label: "Add a key", onClick: p.onAddKey }]}>Atlas needs a key before it can answer. Several providers give one for free, and it stays in this browser.</BoxNotice>;
  }
  if (p.keyNeeded === "model") {
    return (
      <BoxNotice
        actions={[
          { label: "Add a key", onClick: p.onAddKey },
          { label: "Use a free model", onClick: p.onFreeModel },
        ]}
      >
        This model needs your own key. It stays in this browser. Or carry on with a free model.
      </BoxNotice>
    );
  }
  return null;
}
