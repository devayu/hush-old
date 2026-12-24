"use client";

import { RESERVED_PROJECT_SLUGS } from "@hush/shared";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { createProjectAction } from "@/app/(app)/[org]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { detailFor } from "@/lib/action-result";
import { joinList, slugify } from "@/lib/format";
import { RESERVED_SLUG_MESSAGE, SLUG_MESSAGE, validateProject } from "@/lib/validation";

type Errors = { name?: string; slug?: string; form?: string };

/**
 * Inline create row above the project grid, not a dialog. Esc or Cancel hands focus back to the opener.
 */
export function CreateProjectPanel({ org, onClose }: { org: string; onClose: () => void }) {
  const router = useRouter();
  return (
    <ViewfinderFrame as="section" aria-labelledby="new-project-title" className="q-panel-in mb-5 p-pane">
      <h2 id="new-project-title" className="mb-3 type-title">
        New project
      </h2>
      <CreateProjectForm
        org={org}
        onClose={onClose}
        onCreated={({ slug, envs }) => {
          toast(envs.length ? `Created ${slug} with ${joinList(envs)}.` : `Created ${slug}.`);
          router.push(`/${org}/${slug}`);
        }}
      />
    </ViewfinderFrame>
  );
}

/** Name and slug. The slug follows the name until the user edits it. Shared with the guided setup. */
export function CreateProjectForm({
  org,
  onCreated,
  onClose,
}: {
  org: string;
  onCreated: (project: { slug: string; envs: string[] }) => void;
  /** Adds Cancel and Esc. */
  onClose?: () => void;
}) {
  const fail = useActionFailure();
  const ids = React.useId();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const slugRef = React.useRef<HTMLInputElement>(null);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    nameRef.current?.focus();
  }, []);

  function focusFirst(e: Errors) {
    if (e.name) nameRef.current?.focus();
    else if (e.slug) slugRef.current?.focus();
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const errs = validateProject(name, slug);
    setErrors(errs);
    if (errs.name || errs.slug) {
      focusFirst(errs);
      return;
    }
    setPending(true);
    let result: Awaited<ReturnType<typeof createProjectAction>>;
    try {
      result = await createProjectAction(org, { slug, name: name.trim() });
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      const envs = [...result.data.environments].sort((a, b) => a.position - b.position).map((x) => x.slug);
      onCreated({ slug: result.data.project.slug, envs });
      return;
    }
    setPending(false);
    const err = result.error;
    if (fail(err)) return;
    let next: Errors;
    if (err.status === 409) next = { slug: `A project with the slug ${slug} already exists.` };
    else if (err.status === 400) {
      next = {
        name: detailFor(err, "name"),
        slug: detailFor(err, "slug")
          ? RESERVED_PROJECT_SLUGS.includes(slug)
            ? RESERVED_SLUG_MESSAGE
            : SLUG_MESSAGE
          : undefined,
      };
      if (!next.name && !next.slug) next.form = err.message;
    } else next = { form: err.message || "Couldn't create the project. Try again." };
    setErrors(next);
    focusFirst(next);
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
      className="q-enter flex flex-col gap-2"
    >
      <div className="flex items-start gap-3 max-sm:flex-col max-sm:items-stretch">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Label htmlFor={`${ids}-name`}>Name</Label>
          <Input
            ref={nameRef}
            id={`${ids}-name`}
            placeholder="Billing API"
            autoComplete="off"
            value={name}
            readOnly={pending}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${ids}-name-error` : undefined}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
              setErrors((x) => ({ ...x, name: undefined, form: undefined }));
            }}
          />
          <FieldError id={`${ids}-name-error`}>{errors.name}</FieldError>
        </div>
        <div className="flex w-56 flex-col gap-2 max-sm:w-full">
          <Label htmlFor={`${ids}-slug`}>Slug</Label>
          <Input
            ref={slugRef}
            id={`${ids}-slug`}
            placeholder="billing-api"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            className="font-mono sm:text-[13px]"
            value={slug}
            readOnly={pending}
            maxLength={63}
            aria-invalid={errors.slug ? true : undefined}
            aria-describedby={errors.slug ? `${ids}-slug-error` : undefined}
            onChange={(e) => {
              const v = e.target.value;
              setSlug(v);
              // Clearing the field hands it back to auto-derivation.
              setSlugEdited(v !== "");
              setErrors((x) => ({ ...x, slug: undefined, form: undefined }));
            }}
          />
          <FieldError id={`${ids}-slug-error`}>{errors.slug}</FieldError>
        </div>
        <div className="flex gap-3 pt-7 max-sm:pt-1">
          <GuardedButton type="submit" variant="primary" size="form" aria-busy={pending} disabled={pending}>
            <PendingLabel pending={pending} idle="Create project" busy="Creating…" />
          </GuardedButton>
          {onClose ? (
            <Button variant="ghost" size="form" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
      {errors.form ? (
        <p role="alert" className="type-caption text-destructive-text">
          {errors.form}
        </p>
      ) : null}
    </form>
  );
}
