import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import localFont from "next/font/local";

/** Departure Mono (OFL, see app/fonts/OFL.txt). Display only, at 22/33/44px. */
export const pixel = localFont({
  src: "./fonts/DepartureMono-Regular.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-pixel",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  fallback: ["IBM Plex Mono", "ui-monospace", "monospace"],
});

export const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
  display: "swap",
});

export const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const fontVariables = `${pixel.variable} ${sans.variable} ${mono.variable}`;
