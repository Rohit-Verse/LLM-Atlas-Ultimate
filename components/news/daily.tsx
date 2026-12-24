"use client";

import * as React from "react";
import { Bell, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Toggle } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TOPIC_IDS, topicLabel } from "@/lib/news/topics";
import { currentSubscription, detectPushSupport, fetchPushConfig, sendPreviewPush, subscribeToPush, unsubscribeFromPush, updatePushPreferences } from "@/lib/push/client";
import { DEFAULT_PUSH_PREFERENCES, type DigestCadence, type PushPreferences } from "@/lib/push/types";

const OFTEN: Record<DigestCadence, string> = { daily: "Once a day", "twice-daily": "Morning and evening", breaking: "Only big news", off: "Paused" };
const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * The day's stories as a notification.
 *
 * A browser asks for permission once. Turned down, it never asks again, so it
 * is only asked after somebody has read what for and pressed the button. Where
 * it cannot work, there is no bell.
 */
export function DailyNews() {
  const [state, setState] = React.useState<"unknown" | "none" | "iphone" | "blocked" | "off" | "asking" | "on">("unknown");
  const [lasting, setLasting] = React.useState(true);
  const [wants, setWants] = React.useState<PushPreferences>(DEFAULT_PUSH_PREFERENCES);
  const [said, setSaid] = React.useState("");
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    let gone = false;
    void (async () => {
      const config = await fetchPushConfig();
      const can = detectPushSupport();
      const now = !config.enabled
        ? "none"
        : !can.supported
          ? can.reason === "ios-needs-install"
            ? "iphone"
            : "none"
          : (await currentSubscription())
            ? "on"
            : Notification.permission === "denied"
              ? "blocked"
              : "off";
      if (gone) return;
      setLasting(config.durable);
      setState(now);
    })().catch(() => {});
    return () => {
      gone = true;
    };
  }, []);

  if (state === "unknown" || state === "none") return null;

  const turnOn = async () => {
    setState("asking");
    setSaid("");
    const r = await subscribeToPush(wants);
    setState(r.status === "subscribed" ? "on" : r.status === "denied" ? "blocked" : "off");
    if (r.status === "error") setSaid(r.message);
  };
  const change = (patch: Partial<PushPreferences>) => {
    const next = { ...wants, ...patch };
    setWants(next);
    void updatePushPreferences(next);
  };
  const tryOne = async () => {
    setSending(true);
    const r = await sendPreviewPush(wants);
    setSending(false);
    setSaid(r.ok ? "Sent. Look at your notifications." : (r.message ?? "It could not be sent."));
  };

  const on = state === "on";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span>
          <IconButton label="Daily news" on={on} className="size-9">
            {on ? <BellRing /> : <Bell />}
          </IconButton>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(21rem,calc(100vw-1rem))] space-y-3 text-sm" aria-label="Daily news">
        <h2 className="text-body font-semibold">{on ? "Daily news is on" : "The day’s news, once a day"}</h2>
        {state === "iphone" ? (
          <p className="text-soft">On iPhone and iPad this works once Atlas is on your Home Screen. Tap Share, then Add to Home Screen, and open Atlas from there.</p>
        ) : state === "blocked" ? (
          <p className="text-soft">Your browser blocks notifications from Atlas. You can allow them again from the padlock in the address bar.</p>
        ) : !on ? (
          <>
            <p className="text-soft">One notification with the stories that mattered. No account needed, and you can stop it here.</p>
            {!lasting && <p className="text-muted-foreground">This server has no database, so it forgets this when it restarts.</p>}
            <Button variant="primary" onClick={() => void turnOn()} disabled={state === "asking"}>
              {state === "asking" ? "Waiting for your permission" : "Turn it on"}
            </Button>
          </>
        ) : (
          <>
            <div className="grid gap-2">
              <Pick label="How often" value={wants.cadence} onChange={(v) => change({ cadence: v as DigestCadence })} options={Object.entries(OFTEN)} />
              {(wants.cadence === "daily" || wants.cadence === "twice-daily") && (
                <Pick label="At" value={String(wants.hour)} onChange={(v) => change({ hour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => [String(h), clock(h)])} />
              )}
              <Pick label="Stories" value={String(wants.maxStories)} onChange={(v) => change({ maxStories: Number(v) })} options={[3, 5, 8, 10].map((n) => [String(n), String(n)])} />
            </div>
            <label className="flex min-h-8 cursor-pointer items-center gap-2.5">
              <Checkbox checked={wants.verifiedOnly} onCheckedChange={(v) => change({ verifiedOnly: v === true })} />
              Only what is confirmed
            </label>
            <fieldset>
              <legend className="mb-1.5 text-muted-foreground">{wants.topics.length ? "About" : "About everything, or only"}</legend>
              <div className="flex flex-wrap gap-1.5">
                {TOPIC_IDS.map((t) => (
                  <Toggle key={t} on={wants.topics.includes(t)} onClick={() => change({ topics: wants.topics.includes(t) ? wants.topics.filter((x) => x !== t) : [...wants.topics, t] })}>
                    {topicLabel(t)}
                  </Toggle>
                ))}
              </div>
            </fieldset>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void tryOne()} disabled={sending}>
                Send one now
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void unsubscribeFromPush();
                  setState("off");
                  setSaid("");
                }}
              >
                Turn it off
              </Button>
            </div>
          </>
        )}
        {said && (
          <p role="status" className="text-muted-foreground">
            {said}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const id = React.useId();
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center">
      <span id={id} className="text-muted-foreground">
        {label}
      </span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-labelledby={id} className="h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => (
            <SelectItem key={v} value={v}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
