"use client";

import * as React from "react";

/**
 * A section whose `.reveal` parts come in once, when it is scrolled to (motion.css). It is plain until this runs, so it
 * shows without scripts, and it stays plain when it is on screen already or the visitor wants less motion.
 */
export function Reveal(props: React.ComponentProps<"section">) {
  const ref = React.useRef<HTMLElement>(null);
  const [state, setState] = React.useState<"wait" | "in">();

  React.useEffect(() => {
    const section = ref.current;
    if (!section || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (section.getBoundingClientRect().top < window.innerHeight * 0.85) return;
    setState("wait");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setState("in");
        observer.disconnect();
      },
      { rootMargin: "0px 0px -15% 0px" },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  // Drawings that repeat only run while their section is on screen.
  React.useEffect(() => {
    const section = ref.current;
    if (!section) return;
    const observer = new IntersectionObserver(([entry]) => {
      section.dataset.live = entry?.isIntersecting ? "on" : "off";
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return <section ref={ref} data-reveal={state} {...props} />;
}
