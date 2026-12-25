"use client";

import { useTheme } from "next-themes";
import { flushSync } from "react-dom";
import { CREDENTIAL_ON_SCREEN, revealFrames } from "@/lib/pixel-reveal";

let running: ViewTransition | undefined;

export function useThemeReveal() {
  const { theme, setTheme } = useTheme();

  function changeTheme(next: string, origin: HTMLElement | null) {
    const root = document.documentElement;
    const dark = next === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : next === "dark";
    running?.skipTransition();
    // Never retain a visible credential in the old theme's snapshot.
    if (
      !origin ||
      !document.startViewTransition ||
      dark === root.classList.contains("dark") ||
      matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches ||
      document.querySelector(CREDENTIAL_ON_SCREEN)
    ) {
      setTheme(next);
      return;
    }
    const rect = origin.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    root.dataset.themeReveal = "";
    const transition = document.startViewTransition(() => flushSync(() => setTheme(next)));
    running = transition;
    let reveal: Animation | undefined;
    transition.ready.then(
      () => {
        reveal = root.animate(revealFrames(x, y), {
          duration: 560,
          easing: "cubic-bezier(.32,.08,.2,1)",
          pseudoElement: "::view-transition-new(root)",
          fill: "backwards",
        });
      },
      () => {
        // A second toggle or navigation can interrupt a pending snapshot.
      },
    );
    const finish = () => {
      reveal?.cancel();
      if (running !== transition) return;
      delete root.dataset.themeReveal;
      running = undefined;
    };
    transition.finished.then(finish, finish);
  }

  return { theme, changeTheme };
}
