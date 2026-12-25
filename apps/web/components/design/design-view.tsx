"use client";

import { CopyIcon, EyeIcon, PlusIcon, Trash2Icon } from "lucide-react";
import * as React from "react";
import { BlockLoader } from "@/components/q/block-loader";
import { Code } from "@/components/q/code";
import { Command } from "@/components/q/command";
import { EmptyState } from "@/components/q/empty-state";
import { CoverageBar } from "@/components/q/env-strip";
import { FieldError } from "@/components/q/field-error";
import { Kbd } from "@/components/q/kbd";
import { Mark } from "@/components/q/mark";
import { Page } from "@/components/q/page";
import { PageHeader } from "@/components/q/page-header";
import { Pane, PaneBar, PaneFoot, PaneScroll } from "@/components/q/pane";
import { PendingLabel } from "@/components/q/pending-label";
import { PixelIcon } from "@/components/q/pixel-icon";
import { SearchField } from "@/components/q/search-field";
import { SharedMark } from "@/components/q/shared-mark";
import { Skeleton } from "@/components/q/skeleton";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { NavigationProgress } from "@/components/q/workspace-link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { playIntro } from "@/lib/intro";
import { cn } from "@/lib/utils";

const SECTIONS = [
  ["colour", "Colour"],
  ["type", "Type"],
  ["scale", "Layout scale"],
  ["pages", "Pages and panes"],
  ["buttons", "Buttons"],
  ["fields", "Fields"],
  ["status", "Status"],
  ["loading", "Loading"],
  ["secrets", "Secrets"],
  ["empty", "Empty states"],
  ["motion", "Motion"],
] as const;

type SectionId = (typeof SECTIONS)[number][0];

function Section({ id, rule, children }: { id: SectionId; rule: string; children: React.ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid scroll-mt-6 gap-x-10 gap-y-4 border-line border-t py-8 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="type-title">
          {SECTIONS.find(([s]) => s === id)?.[1]}
        </h2>
        <p className="max-w-prose type-body text-pretty text-foreground-2">{rule}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
    </section>
  );
}

function Swatches({ title, tokens }: { title: string; tokens: [name: string, use: string][] }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="type-label text-foreground-3">{title}</h3>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-5 gap-y-3">
        {tokens.map(([name, use]) => (
          <li key={name} className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="size-9 shrink-0 border border-frame"
              style={{ backgroundColor: `var(--${name})` }}
            />
            <span className="flex min-w-0 flex-col">
              <code className="type-mono-sm">{name}</code>
              <span className="type-caption text-foreground-3">{use}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TYPE = [
  ["type-page", "Projects", "The one h1 of a page"],
  ["type-title", "Not linked", "Section and panel titles"],
  ["type-body", "Values are encrypted before they are saved.", "Default text"],
  ["type-body-strong", "Create token", "Buttons, names in a list"],
  ["type-label", "Environment", "Field labels"],
  ["type-caption", "Used 4m ago", "Metadata, counts, hints"],
  ["type-th", "Status", "Table headings"],
  ["type-mono", "DATABASE_URL", "Keys, values, commands"],
  ["type-mono-sm", "storefront / dev", "Slugs and scopes in metadata"],
  ["type-pixel-22", "No projects yet", "Empty states and setup steps"],
  ["type-pixel-11", "Esc", "Shortcut keys"],
] as const;

const SCALE = [
  ["w-control", "36px", "control", "Header buttons, fields, segmented controls"],
  ["w-row", "40px", "row", "One line of a table"],
  ["w-bar", "44px", "bar", "The bar above or below data"],
  ["w-pane", "16px", "pane", "Inline padding of panes, bars and cells"],
] as const;

const MOTION = [
  ["Press a button", "150ms", "scale 0.98, corner lines pull in"],
  ["Hover a row or control", "150ms", "background only"],
  ["Hover a framed button", "200ms", "corner lines reach out from 4 to 7px"],
  ["Tick a box", "180ms", "check grows from 0.72, leaves at once"],
  ["Selected tab or segment", "255ms", "slides to its new place"],
  ["Next page is slow", "after 120ms", "blocks fill in 900ms, then blink"],
  ["Open another page", "360ms", "comes from the side the tab went to, in parts 40ms apart"],
  ["Open a public page", "560ms", "spreads from the link, over the last page"],
  ["Project title between pages", "250ms", "moves to its new place"],
  ["Open a part of a page", "240ms", "unrolls, closes at once"],
  ["Open a menu", "200ms", "grows from its button, fades in 120ms"],
  ["Open a dialog or sheet", "280ms", "rises or slides in, leaves in 160ms"],
  ["New or changed row", "1600ms", "cobalt rail draws, stays, leaves"],
  ["Deleted row", "160ms", "fades to 40% until the list is new"],
  ["Hide a value", "180ms", "dissolves in six steps"],
  ["Copied", "1600ms", "check lands in 180ms, then returns"],
  ["Switch theme", "560ms", "spreads from the button"],
  ["Reach the features on /", "420ms", "parts rise 45ms apart, once"],
  ["Choose a feature on /", "420ms", "its proof rolls down, a command types 20ms a letter"],
  ["First load of a session", "1260ms", "noise goes quiet, locks, opens the page"],
] as const;

/** Everything here is the shipped component, so this page cannot drift from the app. */
export function DesignView() {
  const [query, setQuery] = React.useState("");
  const [segment, setSegment] = React.useState("all");
  const [pending, setPending] = React.useState(false);
  React.useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(false), 1500);
    return () => clearTimeout(timer);
  }, [pending]);

  return (
    <Page>
      <PageHeader title="Design system" />
      <div className="grid gap-x-12 lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Sections" className="mb-6 lg:sticky lg:top-6 lg:self-start">
          <ul className="flex flex-wrap gap-x-4 lg:flex-col">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex min-h-9 items-center type-body text-foreground-2 underline-offset-4 hover:text-foreground hover:underline max-sm:min-h-11"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          <Section
            id="colour"
            rule="Use the token for the job, never a hex value. Cobalt marks the one main action, the selection and set secrets. Red is only for destroying something."
          >
            <Swatches
              title="Surfaces"
              tokens={[
                ["background", "The workspace"],
                ["plate", "Panels and fields"],
                ["surface", "Sticky headers, commands"],
                ["chrome", "Pane footers"],
                ["hover", "Hover"],
                ["selected", "Selection, white text"],
              ]}
            />
            <Swatches
              title="Ink and lines"
              tokens={[
                ["foreground", "Main text"],
                ["foreground-2", "Secondary text"],
                ["foreground-3", "Metadata"],
                ["accent-text", "Links"],
                ["line", "Between rows"],
                ["frame", "Around controls, 3:1"],
              ]}
            />
            <Swatches
              title="Meaning"
              tokens={[
                ["primary", "Main action, white text"],
                ["mark", "Set, coverage, icons"],
                ["warning", "Missing, expired"],
                ["warning-text", "Warning text"],
                ["destructive", "Delete, revoke"],
                ["destructive-text", "Error text"],
                ["secret", "A masked value"],
                ["revealed", "An open value"],
              ]}
            />
          </Section>

          <Section
            id="type"
            rule="General Sans for the interface, IBM Plex Mono for anything you could paste in a terminal, Departure Mono only at 11, 22 and 33px."
          >
            <dl className="flex flex-col">
              {TYPE.map(([role, sample, use]) => (
                <div
                  key={role}
                  className="grid items-baseline gap-x-6 gap-y-1 border-line border-b py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)_14rem]"
                >
                  <dt className="type-mono-sm text-foreground-3">{role}</dt>
                  <dd className={cn(role, "min-w-0 [overflow-wrap:anywhere]")}>{sample}</dd>
                  <dd className="type-caption text-foreground-3">{use}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section
            id="scale"
            rule="Four sizes set the height of everything that repeats. On touch screens controls grow to 44px. Between things, 8px inside a group and at least 16px between groups."
          >
            <ul className="flex flex-col gap-3">
              {SCALE.map(([width, size, name, use]) => (
                <li key={name} className="grid grid-cols-[3rem_7rem_minmax(0,1fr)] items-center gap-3">
                  <span aria-hidden="true" className={cn("h-4 bg-primary", width)} />
                  <code className="type-mono-sm">
                    {name} {size}
                  </code>
                  <span className="type-body text-foreground-2">{use}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="pages"
            rule="A page is a Page, a PageHeader and Panes. With fit, a window of 1024 by 640 or more shows the whole page and only PaneScroll moves. Smaller windows and high zoom scroll the page. Tabs of one page keep the same frame: nothing above the rows moves between them."
          >
            <Pane className="max-w-2xl">
              <PaneBar>
                <SearchField label="Find a key" shortcut="/" value={query} onChange={setQuery} />
                <span className="type-caption text-foreground-3">PaneBar</span>
              </PaneBar>
              <PaneScroll className="max-h-48 overflow-y-auto border-line border-t">
                <div className="sticky top-0 z-10 flex h-9 items-center border-line border-b bg-surface px-pane type-th text-foreground-3">
                  Sticky header, opaque
                </div>
                <ul>
                  {["DATABASE_URL", "LOG_LEVEL", "REDIS_URL", "SENTRY_DSN", "STRIPE_KEY", "WEBHOOK_SECRET"]
                    .filter((k) => k.includes(query.trim().toUpperCase()))
                    .map((k) => (
                      <li
                        key={k}
                        className="flex h-row items-center border-line border-b px-pane type-mono last:border-0"
                      >
                        {k}
                      </li>
                    ))}
                </ul>
              </PaneScroll>
              <PaneFoot>
                <span>PaneFoot</span>
                <span className="flex items-center gap-2">
                  <Kbd>/</Kbd> to search
                </span>
              </PaneFoot>
            </Pane>
          </Section>

          <Section
            id="buttons"
            rule="One primary action in a view. Keep gap-4 between framed buttons so their corner lines stay apart. Icon buttons need a label."
          >
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="primary">
                <PlusIcon aria-hidden="true" />
                Primary
              </Button>
              <Button>Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="destructive">Destructive</Button>
              <Button variant="destructive-ghost">
                <Trash2Icon aria-hidden="true" />
                Destructive ghost
              </Button>
              <Button variant="ghost" size="icon" aria-label="Copy (example)">
                <CopyIcon />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="primary" disabled>
                Disabled
              </Button>
              <Button variant="primary" aria-busy={pending} disabled={pending} onClick={() => setPending(true)}>
                <PendingLabel pending={pending} idle="Click to see pending" busy="Saving…" />
              </Button>
              <span className="on-cobalt flex p-5">
                <Button variant="inverse">Inverse, on cobalt</Button>
              </span>
            </div>
          </Section>

          <Section
            id="fields"
            rule="Every field has a label above it. An error names the fix, sits under its field and takes the focus. Fields are 16px on phones so iOS does not zoom."
          >
            <div className="grid max-w-2xl items-start gap-5 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="ds-name">Name</Label>
                <Input id="ds-name" placeholder="Billing API" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ds-slug">Slug</Label>
                <Input id="ds-slug" defaultValue="Billing API" aria-invalid aria-describedby="ds-slug-error" />
                <FieldError id="ds-slug-error">Use lowercase letters, numbers and hyphens.</FieldError>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ds-env">Environment</Label>
                <Select defaultValue="dev">
                  <SelectTrigger id="ds-env">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="dev">dev</SelectItem>
                    <SelectItem value="prod">prod</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Label htmlFor="ds-check" className="flex min-h-9 items-center gap-3 self-end">
                <Checkbox id="ds-check" defaultChecked />
                Email me about unusual use
              </Label>
            </div>
            <ToggleGroup
              type="single"
              aria-label="Example filter"
              value={segment}
              onValueChange={(v) => v && setSegment(v)}
              className="w-fit"
            >
              <ToggleGroupItem value="all">All projects</ToggleGroupItem>
              <ToggleGroupItem value="missing">Missing values</ToggleGroupItem>
            </ToggleGroup>
          </Section>

          <Section
            id="status"
            rule="Shape and words carry the state. Colour only supports them. Solid is set or active, hollow is missing or waiting."
          >
            <ul className="flex flex-wrap gap-x-8 gap-y-3 type-body text-foreground-2">
              <li className="flex items-center gap-2">
                <Mark kind="solid" /> Active
              </li>
              <li className="flex items-center gap-2">
                <Mark kind="muted" /> Sending…
              </li>
              <li className="flex items-center gap-2 text-warning-text">
                <Mark kind="hollow-warning" /> Expired
              </li>
              <li className="flex items-center gap-2">
                <span className="font-mono type-body">OPENAI_API_KEY</span>
                <SharedMark name="OPENAI_API_KEY" source={{ key: "OPENAI_API_KEY", env: "prod" }} />
              </li>
            </ul>
            <ul className="grid max-w-md gap-4">
              {(
                [
                  [12, 0],
                  [7, 5],
                  [0, 12],
                ] as const
              ).map(([set, missing]) => (
                <li key={set} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-4">
                  <CoverageBar set={set} missing={missing} />
                  <span className="type-caption tabular-nums text-foreground-3">
                    {set} of {set + missing} set
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="loading"
            rule="A fast answer shows no loader. A skeleton takes the place of the real lines, with the same number and widths for everyone, so it says nothing about the vault. A page that is already open stays until the next one is ready."
          >
            <div className="grid max-w-2xl gap-6 sm:grid-cols-3">
              <div className="flex flex-col gap-3">
                <div aria-hidden="true" className="flex h-row items-center gap-6">
                  <Skeleton className="w-28" />
                  <Skeleton className="ml-auto w-12" />
                </div>
                <span className="type-caption text-foreground-3">First load, after 400ms</span>
              </div>
              <div className="flex flex-col gap-3">
                <span className="relative flex h-row w-24 items-center justify-center type-body">
                  staging
                  <NavigationProgress />
                </span>
                <span className="type-caption text-foreground-3">Next page, after 120ms</span>
              </div>
              <div className="flex flex-col gap-3">
                <span className="flex h-row items-center gap-2 type-caption text-foreground-3">
                  <BlockLoader />
                  Updating audit ledger…
                </span>
                <span className="type-caption text-foreground-3">New data for this page</span>
              </div>
            </div>
          </Section>

          <Section
            id="secrets"
            rule="Every veil has the same width, so it says nothing about the length. An open value sits on a plain plate and hides after 30 seconds, on Esc and when the tab is hidden. Commands never hold a credential."
          >
            <div className="flex flex-wrap items-center gap-6">
              <span className="flex items-center gap-2">
                <span className="flex h-6 w-28 items-center justify-center bg-secret">
                  <span aria-hidden="true" className="bayer-veil h-2.5 w-24" />
                </span>
                <span className="type-caption text-foreground-3">Masked</span>
              </span>
              <span className="flex items-center gap-2">
                <code className="bg-revealed px-2 py-1 type-mono">example-value</code>
                <EyeIcon aria-hidden="true" className="size-4 text-foreground-3" />
                <span className="type-caption text-foreground-3">Open</span>
              </span>
            </div>
            <div className="max-w-md">
              <Command>hush run -- npm run dev</Command>
            </div>
            <p className="type-body text-foreground-2">
              In a sentence, a command such as <Code>hush scan</Code> sits on a light tint.
            </p>
          </Section>

          <Section
            id="empty"
            rule="Say what belongs here and offer the one action that starts it. If nothing matched a filter, offer to clear the filter instead."
          >
            <EmptyState
              icon="key"
              title="No API tokens"
              body="Create a token to give your CLI or deployment access to secrets."
              action={<Button variant="primary">Create token</Button>}
              className="max-w-2xl"
            />
            <div className="flex flex-wrap gap-6 text-mark">
              {(["lock", "folder", "key", "log", "spark"] as const).map((name) => (
                <span key={name} className="flex items-center gap-2">
                  <PixelIcon name={name} className="size-6" />
                  <code className="type-mono-sm text-foreground-3">{name}</code>
                </span>
              ))}
            </div>
          </Section>

          <Section
            id="motion"
            rule="Motion answers an action or shows where something went. Typing, filters and keyboard moves never wait for it. Reduced motion leaves the end state only."
          >
            <ViewfinderFrame className="max-w-2xl">
              <ul className="reading-plate">
                {MOTION.map(([what, time, how]) => (
                  <li
                    key={what}
                    className="grid min-h-row grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1.3fr)] items-center gap-3 border-line border-b px-pane py-2 type-body last:border-0"
                  >
                    <span>{what}</span>
                    <span className="type-mono-sm tabular-nums">{time}</span>
                    <span className="text-foreground-2">{how}</span>
                  </li>
                ))}
              </ul>
            </ViewfinderFrame>
            <div className="flex flex-wrap items-center gap-4">
              <Button onClick={() => playIntro()}>Replay the first load</Button>
              <span className="type-caption text-foreground-3">
                Any key, click, tap or scroll ends it. It does not play with reduced motion or high contrast.
              </span>
            </div>
          </Section>
        </div>
      </div>
    </Page>
  );
}
