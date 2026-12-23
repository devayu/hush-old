export async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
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

/** Reads a single line from stdin (echoed on TTY), prompting on stderr. */
export async function readLine(prompt: string): Promise<string> {
  process.stderr.write(prompt);
  if (!process.stdin.isTTY) {
    const all = await readAllStdin();
    const nl = all.indexOf("\n");
    return (nl === -1 ? all : all.slice(0, nl)).replace(/\r$/, "");
  }
  return await new Promise<string>((resolve) => {
    let buf = "";
    const stdin = process.stdin;
    stdin.resume();
    stdin.setEncoding("utf8");
    const finish = (v: string) => {
      stdin.pause();
      stdin.off("data", onData);
      stdin.off("end", onEnd);
      resolve(v);
    };
    const onData = (chunk: string) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl !== -1) finish(buf.slice(0, nl).replace(/\r$/, ""));
    };
    const onEnd = () => finish(buf.replace(/\r?\n$/, ""));
    stdin.on("data", onData);
    stdin.on("end", onEnd);
  });
}
