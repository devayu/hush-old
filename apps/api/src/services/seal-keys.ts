import { createSealOpener } from "@hush/shared";

type Slot = { opener: ReturnType<typeof createSealOpener>; since: number };

/** How long a key is handed out. It opens boxes for one more round, then it is gone for good. */
const ROTATE_MS = 60 * 60 * 1000;

/**
 * The keys browsers lock new values to. They live in memory only and cannot be exported, so a recording of
 * old traffic stays closed, even for someone who later gets into this server.
 */
export function createSealKeys(now: () => number = Date.now) {
  let current: Slot | null = null;
  let previous: Slot | null = null;

  function rotate(): Slot {
    const age = current ? now() - current.since : Number.POSITIVE_INFINITY;
    if (current && age < ROTATE_MS) return current;
    previous = age < 2 * ROTATE_MS ? current : null;
    current = { opener: createSealOpener("save"), since: now() };
    return current;
  }

  return {
    async publicKey(): Promise<string> {
      return (await rotate().opener).publicKey;
    },
    /** Throws when neither key opens the box. */
    async open(sealed: string, context: string): Promise<string> {
      const openers = [rotate(), previous];
      for (const k of openers) {
        const text = await k?.opener.then((o) => o.open(sealed, context)).catch(() => null);
        if (typeof text === "string") return text;
      }
      throw new Error("bad box");
    },
  };
}

export type SealKeys = ReturnType<typeof createSealKeys>;
