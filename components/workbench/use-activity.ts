"use client";

import * as React from "react";
import { getActivity, getActivityServer, subscribeActivity, type Activity } from "@/lib/workbench/activity";

/** What is at work anywhere in Atlas. */
export const useActivity = (): Activity[] => React.useSyncExternalStore(subscribeActivity, getActivity, getActivityServer);
