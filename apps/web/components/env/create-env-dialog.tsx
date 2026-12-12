"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import { createEnvAction } from "@/app/(app)/[org]/[project]/actions";
import { FieldError } from "@/components/q/field-error";
import { PendingLabel } from "@/components/q/pending-label";
import { GuardedButton, useActionFailure } from "@/components/q/write-guard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { detailFor } from "@/lib/action-result";
import { slugify } from "@/lib/format";
import { SLUG_MESSAGE, validateProject } from "@/lib/validation";

type Errors = { name?: string; slug?: string; form?: string };

/** "New environment in demo": Name + Slug (derived like the project slug), then go to the new env. */
export function CreateEnvDialog({
  org,
  project,
  open,
  onOpenChange,
  returnFocusTo,
}: {
  org: string;
  project: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo?: React.RefObject<HTMLElement | null>;
}) {
  const router = useRouter();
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
    if (open) return;
    setName("");
    setSlug("");
    setSlugEdited(false);
    setErrors({});
    setPending(false);
  }, [open]);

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
    let result: Awaited<ReturnType<typeof createEnvAction>>;
    try {
      result = await createEnvAction(org, project, { slug, name: name.trim() });
    } catch {
      setPending(false);
      fail("network");
      return;
    }
    if (result.ok) {
      const created = result.data.environment.slug;
      toast(`Created ${created}.`);
      onOpenChange(false);
      router.push(`/${org}/${project}/${created}`);
      return;
    }
    setPending(false);
    const err = result.error;
    if (fail(err)) return;
    let next: Errors;
    if (err.status === 409) next = { slug: `An environment with the slug ${slug} already exists in ${project}.` };
    else if (err.status === 400) {
      next = { name: detailFor(err, "name"), slug: detailFor(err, "slug") ? SLUG_MESSAGE : undefined };
      if (!next.name && !next.slug) next.form = err.message;
    } else next = { form: err.message || "Couldn't create the environment. Try again." };
    setErrors(next);
    focusFirst(next);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent
        className="sm:max-w-md"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          if (returnFocusTo?.current?.isConnected) {
            e.preventDefault();
            returnFocusTo.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>New environment in {project}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-name`}>Name</Label>
            <Input
              ref={nameRef}
              id={`${ids}-name`}
              placeholder="Preview"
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
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-slug`}>Slug</Label>
            <Input
              ref={slugRef}
              id={`${ids}-slug`}
              placeholder="preview"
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
                setSlugEdited(v !== "");
                setErrors((x) => ({ ...x, slug: undefined, form: undefined }));
              }}
            />
            <FieldError id={`${ids}-slug-error`}>{errors.slug}</FieldError>
          </div>
          {errors.form ? (
            <p role="alert" className="type-caption text-destructive-text">
              {errors.form}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" size="form" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <GuardedButton type="submit" variant="primary" size="form" aria-busy={pending} disabled={pending}>
              <PendingLabel pending={pending} idle="Create environment" busy="Creating…" />
            </GuardedButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
