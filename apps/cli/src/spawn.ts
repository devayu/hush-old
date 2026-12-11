import { spawn } from "node:child_process";
import { constants } from "node:os";

const FORWARDED = ["SIGTERM", "SIGHUP", "SIGUSR1", "SIGUSR2"] as const;
const IGNORED = ["SIGINT", "SIGQUIT"] as const;

/**
 * D4 spawn: no shell, stdio inherited. SIGINT/SIGQUIT are ignored by the
 * parent (the terminal already sends them to the child's process group);
 * SIGTERM/SIGHUP/SIGUSR1/SIGUSR2 are forwarded. Resolves to the child's exit
 * code, `128 + signal` when killed, or 127 when the command is not found.
 */
export function runChild(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [cmd, ...args] = argv;
  if (!cmd) return Promise.resolve(2);
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", env, cwd: process.cwd() });
    const noop = () => {};
    const forward = (sig: NodeJS.Signals) => () => {
      child.kill(sig);
    };
    const handlers = FORWARDED.map((s) => [s, forward(s)] as const);
    for (const s of IGNORED) process.on(s, noop);
    for (const [s, h] of handlers) process.on(s, h);
    const cleanup = () => {
      for (const s of IGNORED) process.off(s, noop);
      for (const [s, h] of handlers) process.off(s, h);
    };
    child.on("error", (err: NodeJS.ErrnoException) => {
      cleanup();
      if (err.code === "ENOENT") {
        process.stderr.write(`quickie: command not found: ${cmd}\n`);
        resolve(127);
      } else {
        process.stderr.write(`quickie: could not start ${cmd}: ${err.message}\n`);
        resolve(1);
      }
    });
    child.on("exit", (code, signal) => {
      cleanup();
      if (signal) resolve(128 + (constants.signals[signal] ?? 0));
      else resolve(code ?? 1);
    });
  });
}
