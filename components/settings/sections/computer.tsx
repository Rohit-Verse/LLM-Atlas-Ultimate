"use client";

/** The person's own computer: whether Atlas is connected to it, and what it may use there. */

import * as React from "react";
import { Trash2 } from "lucide-react";
import { ConnectComputer } from "@/components/computer/connect";
import { Group, Item, Lead, List, Row, SwitchRow } from "@/components/settings/parts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useComputer } from "@/lib/computer/store";
import { useMounted } from "@/lib/hooks/use-media-query";

export function ComputerSection() {
  const mounted = useMounted();
  const { creds, info, useChrome, sites, connect, disconnect, setUseChrome } = useComputer();
  if (!mounted) return null;
  if (!creds || !info) {
    return (
      <>
        <Lead>A small helper lets Atlas work in one folder of yours, with your own programs, your own servers and a Chrome window where you can sign in. It answers to this computer only, and ends when you close it.</Lead>
        <div className="pt-3">
          <ConnectComputer onCreds={async (c) => void (await connect(c))} />
        </div>
      </>
    );
  }
  return (
    <>
      <Row label={`Connected to ${info.name}`} note={info.root}>
        <Button onClick={disconnect}>Disconnect</Button>
      </Row>
      <Row label="What Atlas may do there" note={info.readOnly ? "Only look. Start the helper anew to change that." : info.noExec ? "Read and change files, and run nothing. Start the helper anew to change that." : `Read and change files, run commands${info.terminal ? ", open real terminals" : ""} and show your servers.`}>
        {null}
      </Row>
      <Group title="Chrome">
        {info.chrome ? (
          <SwitchRow
            label="Let Atlas use a Chrome window"
            note="Pages then open in a window of their own, with nothing of your usual Chrome in it. Sign in there yourself where Atlas should get in. It asks before each new site, and before it sends, buys or deletes anything."
            on={useChrome}
            onChange={() => setUseChrome(!useChrome)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{info.noExec || info.readOnly ? "The helper was started without it." : "Chrome was not found on this computer."}</p>
        )}
        {sites.length > 0 && (
          <>
            <p className="pb-2 pt-3 text-sm">Sites Atlas may use until you close this tab</p>
            <List>
              {sites.map((s) => (
                <Item key={s} name={s}>
                  <IconButton label={`Ask again about ${s}`} onClick={() => useComputer.setState({ sites: sites.filter((x) => x !== s) })}>
                    <Trash2 />
                  </IconButton>
                </Item>
              ))}
            </List>
          </>
        )}
      </Group>
      <Group title="It always asks">
        <p className="text-sm text-muted-foreground">Before a push or a release, and before it touches files that hold keys or decide what runs, such as .env. No setting changes that.</p>
      </Group>
    </>
  );
}
