"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";
import { useThemeReveal } from "./use-theme-reveal";

/** Light / dark switch. Reads the `.dark` class on the page, which other code can change too. */
export function ThemeTogglePill({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { changeTheme } = useThemeReveal();
  const [isDark, setIsDark] = React.useState(false);

  React.useEffect(() => {
    const sync = () => setIsDark(document.documentElement.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return (
    <button
      type="button"
      onClick={(event) => changeTheme(isDark ? "light" : "dark", event.currentTarget)}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "inline-flex h-9 items-center gap-2 overflow-visible px-3 type-pixel-11 text-foreground transition-[background-color,transform] duration-150 hover:bg-hover active:scale-[0.98] max-sm:h-11",
        compact && "w-9 justify-center px-0 max-sm:w-11",
        className,
      )}
    >
      {isDark ? (
        <>
          <SunIcon className="theme-glyph size-4 text-foreground-2" strokeWidth={1.75} aria-hidden="true" />
          {!compact && <span>Light</span>}
        </>
      ) : (
        <>
          <MoonIcon className="theme-glyph size-4 text-foreground-2" strokeWidth={1.75} aria-hidden="true" />
          {!compact && <span>Dark</span>}
        </>
      )}
    </button>
  );
}
