import { printable } from "./text";

export type Option = { label: string; on: boolean };

/** A list to tick on the terminal. Null when the person backs out. Shows what fits and scrolls the rest. */
export async function selectMany(title: string, options: Option[]): Promise<number[] | null> {
  const { stdin, stderr } = process;
  const on = options.map((o) => o.on);
  let at = 0;
  let top = 0;
  let drawn = 0;

  const draw = () => {
    const rows = Math.max(3, Math.min(options.length, (stderr.rows || 24) - 4));
    top = Math.min(Math.max(top, at - rows + 1), at);
    const width = Math.max(20, (stderr.columns || 80) - 1);
    const shown = options.slice(top, top + rows).map((o, i) => {
      const n = top + i;
      return `${n === at ? ">" : " "} [${on[n] ? "x" : " "}] ${printable(o.label)}`.slice(0, width);
    });
    const chosen = on.filter(Boolean).length;
    const more = options.length > rows ? `${top + 1}-${top + shown.length} of ${options.length}. ` : "";
    const foot = `${more}${chosen} chosen. Space selects, a selects all, enter goes on, esc stops.`;
    const lines = [title.slice(0, width), ...shown, foot.slice(0, width)];
    stderr.write(`${erase()}${lines.join("\n")}\n`);
    drawn = lines.length;
  };
  const erase = () => (drawn > 0 ? `\x1b[${drawn}A\x1b[J` : "");

  return await new Promise((resolve) => {
    const finish = (answer: number[] | null) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stderr.write(`${erase()}\x1b[?25h`);
      resolve(answer);
    };
    const onData = (chunk: string) => {
      // Several keys can arrive at once, and an arrow is one key of three characters.
      for (const [key] of chunk.matchAll(/\p{Cc}[[O][A-Z]|[\s\S]/gu)) {
        if (key === "\x03") {
          finish(null);
          process.exit(130);
        }
        if (key === "\x1b" || key === "q") return finish(null);
        if (key === "\r" || key === "\n") return finish(on.flatMap((yes, i) => (yes ? [i] : [])));
        if (key === " ") on[at] = !on[at];
        if (key === "a") on.fill(!on.every(Boolean));
        if (key === "\x1b[A" || key === "\x1bOA" || key === "k") at = Math.max(0, at - 1);
        if (key === "\x1b[B" || key === "\x1bOB" || key === "j") at = Math.min(options.length - 1, at + 1);
      }
      draw();
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    stdin.on("data", onData);
    stderr.write("\x1b[?25l");
    draw();
  });
}
