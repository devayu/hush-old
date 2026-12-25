"use client";

import { useEffect, ViewTransition } from "react";
import { CREDENTIAL_ON_SCREEN, revealFrames } from "@/lib/pixel-reveal";

let from = { x: 0, y: 0 };

function reset(root: HTMLElement) {
  delete root.dataset.wipe;
  root.style.viewTransitionName = "";
}

/** Opens the page over the last one, from the link that was pressed, with the pixel edge of the theme change. */
function open() {
  const root = document.documentElement;
  if (root.dataset.wipe === undefined) return;
  const wipe = root.animate(revealFrames(from.x, from.y), {
    duration: 560,
    easing: "cubic-bezier(.32,.08,.2,1)",
    pseudoElement: "::view-transition-new(root)",
    fill: "backwards",
  });
  const done = () => reset(root);
  wipe.finished.then(done, done);
  return () => wipe.cancel();
}

/**
 * Put one before the `main` of every public page; React only sees it arrive when no element is around it. Only a link between two such pages opens this way: the dashboard has no mark, so the
 * last vault never stays on screen, and neither does a password that is shown.
 */
export function PageWipe() {
  useEffect(() => {
    const root = document.documentElement;
    const onClick = (e: MouseEvent) => {
      reset(root);
      const link = (e.target as Element).closest?.("a");
      if (!link || link.origin !== location.origin || link.pathname === location.pathname) return;
      // Between the sign-in pages only the fields change, see `login/template.tsx`.
      if (/^\/login\b/.test(link.pathname) && /^\/login\b/.test(location.pathname)) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || document.querySelector(CREDENTIAL_ON_SCREEN)) return;
      if (matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches) return;
      const box = link.getBoundingClientRect();
      from = { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      root.dataset.wipe = "";
      // The name it has anyway. Without it React takes the page out of the transition and leaves only the mark.
      root.style.viewTransitionName = "root";
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return (
    <ViewTransition default="none" enter="page-mark" onEnter={open}>
      <span aria-hidden="true" className="page-mark pointer-events-none fixed top-0 left-0 size-px" />
    </ViewTransition>
  );
}
