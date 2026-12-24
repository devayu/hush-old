import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";

/**
 * - `up`: passes everything on.
 * - `down`: refuses every connection.
 * - `stalled`: connections that are already open stay open and never answer again. New ones work. This is what
 *   made the dashboard say "API unreachable" while the API was fine.
 * - `silent`: takes every connection and never answers.
 * - `locked`: leads to an API that has the wrong master key.
 */
export type RelayMode = "up" | "down" | "stalled" | "silent" | "locked";

/** Stands between a client and the API, to break the connection on purpose. */
export async function startRelay(apiUrl: string, lockedUrl = apiUrl) {
  let mode: RelayMode = "up";
  let seen = 0;
  const open = new Set<Socket>();
  const dead = new WeakSet<Socket>();

  const server = createServer((client) => {
    seen++;
    if (mode === "down") return void client.destroy();
    const upstream = connect(Number(new URL(mode === "locked" ? lockedUrl : apiUrl).port), "127.0.0.1");
    open.add(client);
    if (mode === "silent") dead.add(client);
    client.on("data", (d) => void (dead.has(client) || upstream.write(d)));
    upstream.on("data", (d) => void (dead.has(client) || client.write(d)));
    for (const s of [client, upstream]) {
      s.on("error", () => {});
      s.on("close", () => {
        open.delete(client);
        // A dead connection is one whose end is never announced either.
        if (s === client || !dead.has(client)) client.destroy();
        upstream.destroy();
      });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    set(next: RelayMode) {
      mode = next;
      for (const s of open) {
        if (next === "stalled" || next === "silent") dead.add(s);
        else s.destroy();
      }
    },
    connections: () => seen,
    async stop() {
      for (const s of open) s.destroy();
      server.close();
      await once(server, "close");
    },
  };
}
