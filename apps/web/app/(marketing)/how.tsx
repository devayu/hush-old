import { FileKeyIcon, LaptopIcon, type LucideIcon, ServerIcon } from "lucide-react";
import type * as React from "react";
import { Wordmark } from "@/components/q/wordmark";
import { cn } from "@/lib/utils";
import { MotionToggle } from "./motion-toggle";
import { INSET, Section, Title } from "./panel";

const LINES = [
  ["OPENAI_API_KEY", "sk-7f3a…"],
  ["DATABASE_URL", "postgre…"],
  ["STRIPE_SECRET_KEY", "sk_9c1e…"],
] as const;
const PLACES: [LucideIcon, string][] = [
  [LaptopIcon, "Your laptop"],
  [ServerIcon, "Your server or CI"],
];

const PAD = "px-5 sm:px-8";
const HEAD = cn(PAD, "flex h-11 items-center justify-between gap-4 type-body-strong");

/**
 * The lines of one panel. Each copy that moves (`motion`) crosses the whole panel, so it leaves where the next begins. Those
 * that leave are solid: they slide off the line that stays.
 */
function Lines({ copies, veiled }: { copies: string[]; veiled?: boolean }) {
  return (
    <ul className="isolate mt-6 overflow-hidden lg:mt-8">
      {LINES.map(([key, value], i) => (
        <li key={key} className="relative h-11" style={{ "--i": i } as React.CSSProperties}>
          <span
            aria-hidden="true"
            className={cn(
              "absolute inset-x-5 bottom-0 border-b border-dotted sm:inset-x-8",
              veiled ? "border-white/30" : "border-frame/50",
            )}
          />
          {copies.map((motion, copy) => (
            <span
              key={motion}
              aria-hidden={copy > 0 || undefined}
              className={cn(
                PAD,
                "absolute inset-x-0 top-0 bottom-px flex items-center gap-4 type-mono xl:type-mono-lg",
                motion,
              )}
            >
              <span className="w-[17ch] shrink-0">{key}</span>
              {veiled ? (
                // A hidden value looks as it does in the dashboard.
                <span className="h-3 w-[8ch] shrink-0 dither-50 [--dither:white]" />
              ) : (
                <span className="w-[8ch] shrink-0 text-mark">{value}</span>
              )}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The command that takes the lines over the border it sits on. It lights up while they cross. */
function Command({ children, motion }: { children: string; motion: string }) {
  return (
    <div className="absolute top-0 left-1/2 z-10 -translate-1/2 border border-frame bg-background text-foreground lg:top-auto lg:bottom-8 lg:left-0 lg:translate-y-0">
      <code className="block px-3 py-2 type-mono whitespace-nowrap">{children}</code>
      <span
        aria-hidden="true"
        className={cn(
          "absolute -inset-px grid place-items-center bg-foreground type-mono whitespace-nowrap text-background opacity-0",
          motion,
        )}
      >
        {children}
      </span>
    </div>
  );
}

/**
 * What hush does, as one movement (`flow-*` in motion.css). The lines of a .env file slide into hush, and from there into
 * every computer. The panels are equally wide and show the same line at the same moment, one as text and one veiled, so a
 * value is hidden exactly where it crosses the border.
 */
export function How() {
  return (
    <Section id="how" className="pt-24 md:pt-40">
      <div className={cn(INSET, "flex items-start justify-between gap-4")}>
        <Title id="how" rest="Start any project with them.">
          Save your keys once.
        </Title>
        <MotionToggle />
      </div>
      <div className="reveal mt-14 grid border-y border-border [--i:1] md:mt-20 md:border-x lg:grid-cols-3">
        <div className="pt-8 pb-14 lg:pb-28">
          <p className={HEAD}>
            <span className="flex items-center gap-3">
              <FileKeyIcon aria-hidden="true" className="size-5 text-mark" />
              Your .env file
            </span>
          </p>
          <Lines copies={["", "flow-give z-10 bg-background opacity-0"]} />
        </div>

        <div className="relative bg-(--cobalt) pt-8 pb-14 text-white lg:pb-28">
          <Command motion="flow-lit-up">hush up</Command>
          <div className={HEAD}>
            <Wordmark />
            <p>Kept encrypted</p>
          </div>
          <Lines veiled copies={["flow-keep", "flow-send z-10 bg-(--cobalt) opacity-0"]} />
        </div>

        <div className="relative pt-8 pb-14 lg:pb-28">
          <Command motion="flow-lit-run">hush run</Command>
          <div className={HEAD}>
            <ul className="h-11 overflow-hidden">
              {[...PLACES, ...PLACES.slice(0, 1)].map(([Icon, place], i) => (
                <li
                  key={i === PLACES.length ? "again" : place}
                  aria-hidden={i === PLACES.length || undefined}
                  className="flow-place flex h-11 items-center gap-3"
                >
                  <Icon aria-hidden="true" className="size-5 text-mark" />
                  {place}
                </li>
              ))}
            </ul>
          </div>
          <Lines copies={["flow-first", "flow-second opacity-0"]} />
        </div>
      </div>
    </Section>
  );
}
