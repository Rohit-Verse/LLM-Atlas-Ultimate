"use client";

import dynamic from "next/dynamic";

// Loaded on demand so the switcher costs the workspace shell nothing up front;
// it renders only in billing test mode anyway.
const TestPlanSwitcher = dynamic(
  () => import("./test-plan-switcher").then((m) => m.TestPlanSwitcher),
  { ssr: false },
);

export function TestPlanSwitcherMount() {
  return <TestPlanSwitcher />;
}
