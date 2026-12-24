"use client";

import { SearchIcon, XIcon } from "lucide-react";
import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Kbd } from "./kbd";

/** Filters a list as you type. Esc clears it; a second Esc goes to `onEscape`. */
export function SearchField({
  ref,
  label,
  value,
  onChange,
  placeholder = label,
  shortcut,
  onEscape,
  className,
}: {
  ref?: React.Ref<HTMLInputElement>;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Shown in the empty field. The page binds the key itself. */
  shortcut?: string;
  onEscape?: () => void;
  className?: string;
}) {
  const input = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => input.current as HTMLInputElement);
  return (
    <div className={cn("relative w-72 min-w-0 max-sm:w-full", className)}>
      <SearchIcon
        aria-hidden="true"
        strokeWidth={1.5}
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground-3"
      />
      <Input
        ref={input}
        type="search"
        aria-label={label}
        aria-keyshortcuts={shortcut}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || (!value && !onEscape)) return;
          e.preventDefault();
          e.stopPropagation();
          if (value) onChange("");
          else onEscape?.();
        }}
        className="pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          aria-label={`Clear ${label.toLowerCase()}`}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
          className="absolute top-1/2 right-1 inline-flex size-7 -translate-y-1/2 items-center justify-center text-foreground-3 transition-colors duration-150 hover:bg-hover hover:text-foreground max-sm:size-9"
        >
          <XIcon className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      ) : shortcut ? (
        <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">{shortcut}</Kbd>
      ) : null}
    </div>
  );
}
