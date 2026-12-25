import { spawn } from "node:child_process";

/** False where a browser would open on another screen than the one the person looks at, or not at all. */
function hasBrowser(env: NodeJS.ProcessEnv): boolean {
  if (env.HUSH_NO_BROWSER || env.CI || env.SSH_CONNECTION || env.SSH_TTY) return false;
  if (process.platform === "linux") return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  return true;
}

/** Opens `url` if it can. The caller prints the address too, so a failure is not worth a word. */
export function openBrowser(url: string, env = process.env): void {
  if (!hasBrowser(env)) return;
  const [cmd, ...args] =
    process.platform === "darwin"
      ? ["/usr/bin/open", url]
      : process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler", url]
        : ["xdg-open", url];
  try {
    const child = spawn(cmd as string, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Nothing to open it with.
  }
}
