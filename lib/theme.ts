import * as React from "react";
import { COMPUTER_IS_LIGHT, THEME_KEY } from "./theme-script";

/**
 * Light or dark, kept in this browser.
 *
 * A store beside React and not a context around the page. React throws away what
 * the server wrote for a part of the page that is still waiting as soon as a
 * context above it changes, even to an equal value: the page blinked, and what
 * had been typed in it was gone. A store reaches only those who read it.
 */
export type Theme = "light" | "dark";
/** "system" goes with the computer, and changes when it does. */
export type ThemeChoice = Theme | "system";

let choice: ThemeChoice | null = null;
let shown: Theme | null = null;
const listeners = new Set<() => void>();

function kept(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
}

const computer = () => window.matchMedia(COMPUTER_IS_LIGHT);
const themeOf = (c: ThemeChoice): Theme => (c === "system" ? (computer().matches ? "light" : "dark") : c);
const getChoice = (): ThemeChoice => (choice ??= kept());
const getTheme = (): Theme => (shown ??= themeOf(getChoice()));

function paint(theme: Theme): void {
  const page = document.documentElement;
  // All at once: a hundred things fading at their own pace looks like a fault.
  const still = document.createElement("style");
  still.append("*,*::before,*::after{transition:none!important}");
  document.head.append(still);
  page.classList.remove("light", "dark");
  page.classList.add(theme);
  page.style.colorScheme = theme;
  // Reading a style makes the browser apply the new one before the fades are back.
  void getComputedStyle(document.body).color;
  setTimeout(() => still.remove(), 1);
}

function take(next: ThemeChoice): void {
  const before = getTheme();
  choice = next;
  shown = themeOf(next);
  if (shown !== before) paint(shown);
  for (const tell of [...listeners]) tell();
}

export function setTheme(next: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // It then holds for this visit.
  }
  take(next);
}

/** Changed in another tab. */
const onStorage = (e: StorageEvent) => {
  if (e.key === THEME_KEY) take(kept());
};
const onComputer = () => {
  if (getChoice() === "system") take("system");
};

function subscribe(tell: () => void): () => void {
  if (!listeners.size) {
    window.addEventListener("storage", onStorage);
    computer().addEventListener("change", onComputer);
  }
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
    if (listeners.size) return;
    window.removeEventListener("storage", onStorage);
    computer().removeEventListener("change", onComputer);
  };
}

/** What is on screen, or undefined while a page from the server is taken over: the server cannot know it. */
export function useTheme(): Theme | undefined {
  return React.useSyncExternalStore<Theme | undefined>(subscribe, getTheme, () => undefined);
}

/** What was chosen, for the settings. */
export function useThemeChoice(): ThemeChoice {
  return React.useSyncExternalStore<ThemeChoice>(subscribe, getChoice, () => "dark");
}
