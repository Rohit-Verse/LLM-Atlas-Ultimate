"use client";

import * as React from "react";

const subscribe = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};

/** Whether there is a connection, as far as the browser can tell. */
export const useOnline = (): boolean =>
  React.useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
