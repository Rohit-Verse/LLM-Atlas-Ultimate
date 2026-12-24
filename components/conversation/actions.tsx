"use client";

import * as React from "react";

/**
 * What a piece of the conversation can ask its screen to do.
 *
 * A step naming a file can open it, whether that file lives in a project or in
 * a chat's workspace; the step does not know which. A screen provides what it
 * can do, and a control whose action is missing is not drawn.
 */
export interface ThreadActions {
  openFile?: (path: string, line?: number) => void;
  /** Show one file's change, or all of them. */
  openChanges?: (path?: string) => void;
  openUrl?: (url: string) => void;
  /** Send this as the person's next message. */
  say?: (text: string) => void;
  /** Put this in the message box, for the person to change or send. */
  fill?: (text: string) => void;
  /** This model answers from now on. */
  answerWith?: (modelId: string) => void;
  /** Keep a drawing from an answer as a file of the conversation. */
  keep?: (code: string, title: string) => void;
}

const Context = React.createContext<ThreadActions>({});

export const ThreadActionsProvider = Context.Provider;
export const useThreadActions = () => React.useContext(Context);
