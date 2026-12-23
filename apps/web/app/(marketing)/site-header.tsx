import Link from "next/link";
import { Wordmark } from "@/components/q/wordmark";

const link =
  "flex h-11 items-center px-3 type-body-strong text-white/90 underline-offset-4 hover:text-white hover:underline";

export function SiteHeader() {
  return (
    <header className="relative z-10 flex items-center justify-between gap-4 px-5 pt-4 sm:px-8 lg:px-12">
      <Link href="/" aria-label="hush home" className="flex h-11 items-center">
        <Wordmark />
      </Link>
      <nav aria-label="Main" className="-mr-3 flex">
        <Link href="/agents" className={link}>
          Agents
        </Link>
        <Link href="/security" className={`${link} max-[23rem]:hidden`}>
          Security
        </Link>
        <Link href="/login" className={link}>
          Sign in
        </Link>
      </nav>
    </header>
  );
}
