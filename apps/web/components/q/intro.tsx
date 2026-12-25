import { INTRO_PAGES, playIntro } from "@/lib/intro";

/**
 * The first-load animation, hidden until the script in it says otherwise. It comes first in the body, so the overlay is
 * up before anything else is drawn, and it is in the page from the server, so React finds what it expects.
 */
export function Intro({ nonce }: { nonce?: string }) {
  return (
    <>
      <div className="intro" aria-hidden="true">
        <canvas suppressHydrationWarning />
      </div>
      <script
        nonce={nonce}
        suppressHydrationWarning
        // biome-ignore lint/security/noDangerouslySetInnerHtml: our own function, with nothing from a request in it.
        dangerouslySetInnerHTML={{ __html: `(${playIntro})(${JSON.stringify(INTRO_PAGES.source)})` }}
      />
    </>
  );
}
