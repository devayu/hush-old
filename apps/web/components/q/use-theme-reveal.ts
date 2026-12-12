"use client";

import { useTheme } from "next-themes";
import { flushSync } from "react-dom";

// A circle sampled one horizontal row at a time. Keep the same number of
// vertices in each frame so the browser can interpolate the moving edge.
function revealFrames(x: number, y: number) {
  const { innerWidth: w, innerHeight: h } = window;
  const tile = Math.max(10, Math.ceil(h / 72));
  const end = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) + tile * 2;
  return Array.from({ length: 49 }, (_, frame) => {
    const radius = (end * frame) / 48;
    const left = [];
    const right = [];
    for (let top = 0; top < h; top += tile) {
      const distance = top + tile / 2 - y;
      const length = Math.sqrt(Math.max(0, radius ** 2 - distance ** 2));
      const span = Math.round(length / tile) * tile;
      const bottom = top + tile;
      left.push(`${x - span}px ${top}px, ${x - span}px ${bottom}px`);
      right.push(`${x + span}px ${bottom}px, ${x + span}px ${top}px`);
    }
    return { clipPath: `polygon(${left.join(",")},${right.reverse().join(",")})` };
  });
}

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
      document.querySelector('.bg-revealed, input[autocomplete="current-password"][type="text"]')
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
