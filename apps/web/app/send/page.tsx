import type { Metadata } from "next";
import Link from "next/link";
import { ThemeTogglePill } from "@/components/q/theme-toggle-pill";
import { Wordmark } from "@/components/q/wordmark";
import { SendView } from "@/components/send/send-view";
import { contact } from "../(marketing)/site";

export const metadata: Metadata = {
  title: "Send keys · hush",
  description: "Someone asked you for keys through hush.",
  referrer: "no-referrer",
  robots: { index: false },
};

/** `/send#<secret>`: for someone without an account. Visits are not counted here. */
export default function SendPage() {
  return (
    <main className="flex min-h-dvh flex-col gap-8 bg-background px-4 pt-4 pb-12 sm:px-8">
      <header className="flex items-center justify-between gap-4">
        <Link href="/" aria-label="hush home" className="flex h-11 items-center">
          <Wordmark />
        </Link>
        <ThemeTogglePill compact />
      </header>
      <div className="mx-auto w-full max-w-2xl">
        <SendView contact={contact} />
      </div>
    </main>
  );
}
