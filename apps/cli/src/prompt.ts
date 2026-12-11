export async function readAllStdin(): Promise<string> {
  return await new Response(Bun.stdin.stream()).text();
}

/** Hidden prompt on a TTY (no echo); otherwise all of stdin with one trailing newline stripped. */
export async function readHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return (await readAllStdin()).replace(/\r?\n$/, "");
  process.stderr.write(prompt);
  return await new Promise<string>((resolve) => {
    let buf = "";
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const done = (v: string) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.stderr.write("\n");
      resolve(v);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done(buf);
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}
