import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { PixelField } from "@/components/q/pixel-field";
import { ThemeTogglePill } from "@/components/q/theme-toggle-pill";
import { getMe } from "@/lib/session";
import { safeNext } from "@/lib/utils";
import astronaut from "./hush-astronaut.png";
import { LoginForm } from "./login-form";
import { Visor } from "./visor";

export const metadata: Metadata = { title: "Sign in · hush" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  const result = await getMe();
  if (result.ok) redirect(next);
  const apiState = result.reason === "unauthenticated" ? "ok" : result.reason;

  return (
    <main className="grid min-h-dvh bg-background p-3 max-md:grid-rows-[clamp(134px,min(33svh,100svh-490px),340px)_1fr] md:grid-cols-2 md:p-4">
      <div aria-hidden="true" className="draft-frame isolate bg-primary [--draft-line:var(--cobalt)] md:mr-3">
        <div className="absolute inset-0 overflow-hidden bg-primary">
          <div className="absolute inset-0 max-md:mx-auto max-md:aspect-[3/4] max-md:h-[113%] max-md:max-w-full md:portrait:top-auto md:portrait:h-[min(100%,85vw)]">
            <Image
              src={astronaut}
              alt=""
              fill
              preload
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover object-[50%_10%] mix-blend-lighten max-md:[mask-image:linear-gradient(to_right,transparent,black_7%,black_93%,transparent)]"
            />
            <Visor />
          </div>
          <div className="absolute inset-0 opacity-60 mix-blend-screen">
            <PixelField />
          </div>
        </div>
      </div>
      <section
        aria-label="Account access"
        className="relative flex min-w-0 items-center justify-center px-4 py-10 md:px-10 md:py-20"
      >
        <div className="absolute top-2 right-0 md:top-1 md:right-1">
          <ThemeTogglePill compact />
        </div>
        <div className="login-fields w-full max-w-[360px]">
          <LoginForm next={next} initialApiState={apiState} />
        </div>
      </section>
    </main>
  );
}
