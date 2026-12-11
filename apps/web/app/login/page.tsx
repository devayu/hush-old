import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DitherBand } from "@/components/q/dither";
import { PixelHeading } from "@/components/q/pixel-heading";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · quickie" };

/**
 * Always renders the form unless `/v1/me` proves a live session (then goes to
 * `?next=` or `/`). Never redirects on cookie presence alone, so no loops.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const result = await getMe();
  if (result.ok) redirect(next);
  const apiState = result.ok || result.reason === "unauthenticated" ? "ok" : result.reason;

  return (
    <div className="grid-canvas relative min-h-dvh">
      {/* Card top = a multiple of 32px minus 1, so its top edge sits on a grid line (~20vh). Wordmark + gap = 49px. */}
      <main
        className="relative z-10 mx-auto flex w-full max-w-96 flex-col pb-16 max-sm:max-w-none max-sm:px-4"
        style={{ paddingTop: "max(15px, calc(round(down, 20vh, 32px) - 50px))" }}
      >
        <PixelHeading size={22} as="p" className="mb-4">
          quickie
        </PixelHeading>
        <LoginForm next={next} initialApiState={apiState} />
      </main>
      <DitherBand className="fixed inset-x-0 bottom-0 max-sm:hidden" />
    </div>
  );
}
