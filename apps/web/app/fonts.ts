import { IBM_Plex_Mono } from "next/font/google";
import localFont from "next/font/local";

/** Departure Mono (OFL, see app/fonts/OFL.txt). Display text only, at multiples of 11px. */
const pixel = localFont({
  src: "./fonts/DepartureMono-Regular.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-pixel",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  fallback: ["IBM Plex Mono", "ui-monospace", "monospace"],
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const fontVariables = `${pixel.variable} ${mono.variable}`;
